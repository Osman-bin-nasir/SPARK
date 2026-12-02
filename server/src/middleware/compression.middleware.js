const zlib = require('node:zlib');

const DEFAULT_THRESHOLD_BYTES = 1024;
const COMPRESSIBLE_TYPE_PATTERN = /^(?:text\/|application\/(?:json|javascript|xml|wasm|x-javascript|manifest\+json)|image\/svg\+xml)|\+(?:json|xml)$/i;

function parseAcceptEncoding(headerValue) {
  if (!headerValue) {
    return null;
  }

  let brQuality = null;
  let gzipQuality = null;
  let wildcardQuality = null;

  for (const part of String(headerValue).split(',')) {
    const [rawEncoding, ...params] = part.trim().toLowerCase().split(';');
    const encoding = rawEncoding.trim();

    if (encoding !== 'br' && encoding !== 'gzip' && encoding !== '*') {
      continue;
    }

    let quality = 1;
    for (const param of params) {
      const [key, value] = param.trim().split('=');
      if (key === 'q') {
        const parsed = Number(value);
        quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
      }
    }

    if (encoding === 'br') {
      brQuality = brQuality === null ? quality : Math.max(brQuality, quality);
    } else if (encoding === 'gzip') {
      gzipQuality = gzipQuality === null ? quality : Math.max(gzipQuality, quality);
    } else if (encoding === '*') {
      wildcardQuality = wildcardQuality === null ? quality : Math.max(wildcardQuality, quality);
    }
  }

  // Per RFC 9110, "*" only applies to encodings not explicitly listed.
  const effectiveBr = brQuality !== null ? brQuality : (wildcardQuality ?? 0);
  const effectiveGzip = gzipQuality !== null ? gzipQuality : (wildcardQuality ?? 0);

  if (effectiveBr > 0 && effectiveBr >= effectiveGzip) {
    return 'br';
  }

  if (effectiveGzip > 0) {
    return 'gzip';
  }

  return null;
}

function isCompressibleContentType(contentType) {
  if (!contentType) {
    return false;
  }

  const mimeType = String(contentType).split(';')[0].trim();
  return COMPRESSIBLE_TYPE_PATTERN.test(mimeType);
}

function appendVaryHeader(res, value) {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', value);
    return;
  }

  const parts = String(existing)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  if (!parts.includes(value.toLowerCase())) {
    res.setHeader('Vary', `${existing}, ${value}`);
  }
}

function weakenStrongEtag(res) {
  const etag = res.getHeader('ETag');
  if (typeof etag === 'string' && etag.startsWith('"')) {
    res.setHeader('ETag', `W/${etag}`);
  }
}

function hasNoTransformCacheControl(res) {
  const cacheControl = res.getHeader('Cache-Control');
  return typeof cacheControl === 'string' && /(?:^|,)\s*no-transform\b/i.test(cacheControl);
}

function canCompressResponse(res) {
  if (res.headersSent) {
    return false;
  }

  const statusCode = res.statusCode || 200;
  if (statusCode < 200 || statusCode === 204 || statusCode === 304) {
    return false;
  }

  if (res.getHeader('Content-Encoding')) {
    return false;
  }

  if (hasNoTransformCacheControl(res)) {
    return false;
  }

  return isCompressibleContentType(res.getHeader('Content-Type'));
}

function createCompressor(encoding) {
  if (encoding === 'br') {
    return zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4
      }
    });
  }

  return zlib.createGzip({ level: 6 });
}

function compressBuffer(encoding, buffer, callback) {
  if (encoding === 'br') {
    zlib.brotliCompress(
      buffer,
      { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
      callback
    );
    return;
  }

  zlib.gzip(buffer, { level: 6 }, callback);
}

function toBuffer(chunk, encoding) {
  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }

  return Buffer.from(String(chunk), typeof encoding === 'string' ? encoding : 'utf8');
}

function createCompressionMiddleware({ threshold = DEFAULT_THRESHOLD_BYTES } = {}) {
  return function compressionMiddleware(req, res, next) {
    if (req.method === 'HEAD') {
      next();
      return;
    }

    const encoding = parseAcceptEncoding(req.headers['accept-encoding']);
    if (!encoding) {
      next();
      return;
    }

    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);
    const originalWriteHead = res.writeHead.bind(res);

    let stream = null;
    let decided = false;
    let bypassed = false;
    let pendingStatusMessage = null;
    let waitingForCompressorDrain = false;
    let emittingCompressorDrain = false;

    function applyWriteHeadArgs(statusCode, statusMessage, headers) {
      let resolvedHeaders = headers;
      let resolvedMessage = statusMessage;

      if (typeof statusMessage === 'object' && statusMessage !== null) {
        resolvedHeaders = statusMessage;
        resolvedMessage = undefined;
      }

      if (statusCode) {
        res.statusCode = statusCode;
      }

      if (typeof resolvedMessage === 'string') {
        pendingStatusMessage = resolvedMessage;
      }

      if (resolvedHeaders) {
        if (Array.isArray(resolvedHeaders)) {
          for (let i = 0; i < resolvedHeaders.length; i += 2) {
            res.setHeader(resolvedHeaders[i], resolvedHeaders[i + 1]);
          }
        } else {
          for (const [key, value] of Object.entries(resolvedHeaders)) {
            if (value !== undefined) {
              res.setHeader(key, value);
            }
          }
        }
      }
    }

    function restoreRawMethods() {
      res.write = originalWrite;
      res.end = originalEnd;
      res.writeHead = originalWriteHead;
    }

    function flushWriteHead() {
      if (pendingStatusMessage !== null && !res.headersSent) {
        const msg = pendingStatusMessage;
        pendingStatusMessage = null;
        originalWriteHead(res.statusCode, msg);
      }
    }

    function startStreamingCompression() {
      decided = true;
      appendVaryHeader(res, 'Accept-Encoding');
      res.removeHeader('Content-Length');
      weakenStrongEtag(res);
      res.setHeader('Content-Encoding', encoding);
      // Restore writeHead before writing compressed bytes so Node's _implicitHeader()
      // flushes the HTTP status line and headers onto the socket.
      res.writeHead = originalWriteHead;

      stream = createCompressor(encoding);
      stream.on('data', (compressedChunk) => {
        flushWriteHead();
        if (!originalWrite(compressedChunk)) {
          stream.pause();
        }
      });
      stream.on('drain', () => {
        if (!waitingForCompressorDrain) {
          return;
        }
        waitingForCompressorDrain = false;
        emittingCompressorDrain = true;
        try {
          res.emit('drain');
        } finally {
          emittingCompressorDrain = false;
        }
      });
      res.on('drain', () => {
        if (emittingCompressorDrain) {
          return;
        }
        if (stream) {
          stream.resume();
        }
      });
      stream.on('end', () => {
        if (!res.writableEnded && !res.destroyed) {
          flushWriteHead();
          originalEnd();
        }
      });
      stream.on('error', () => {
        if (!res.writableEnded) {
          res.destroy();
        }
      });
      res.on('close', () => {
        if (stream && !stream.destroyed) {
          stream.destroy();
        }
      });
    }

    res.writeHead = function interceptedWriteHead(statusCode, statusMessage, headers) {
      applyWriteHeadArgs(statusCode, statusMessage, headers);
      return res;
    };

    res.write = function interceptedWrite(chunk, chunkEncoding, callback) {
      if (!decided) {
        const declaredLength = Number(res.getHeader('Content-Length'));
        const hasSmallDeclaredLength = Number.isFinite(declaredLength) && declaredLength < threshold;

        if (!canCompressResponse(res) || hasSmallDeclaredLength) {
          decided = true;
          bypassed = true;
          restoreRawMethods();
          flushWriteHead();
          return originalWrite(chunk, chunkEncoding, callback);
        }

        startStreamingCompression();
      }

      if (bypassed || !stream) {
        return originalWrite(chunk, chunkEncoding, callback);
      }

      const canContinue = stream.write(chunk, chunkEncoding, callback);
      waitingForCompressorDrain = !canContinue;
      return canContinue;
    };

    res.end = function interceptedEnd(chunk, chunkEncoding, callback) {
      let resolvedChunk = chunk;
      let resolvedEncoding = chunkEncoding;
      let resolvedCallback = callback;

      if (typeof chunk === 'function') {
        resolvedCallback = chunk;
        resolvedChunk = undefined;
        resolvedEncoding = undefined;
      } else if (typeof chunkEncoding === 'function') {
        resolvedCallback = chunkEncoding;
        resolvedEncoding = undefined;
      }

      if (stream) {
        if (resolvedChunk !== undefined) {
          stream.end(resolvedChunk, resolvedEncoding, resolvedCallback);
        } else {
          stream.end(resolvedCallback);
        }
        return res;
      }

      if (decided || !resolvedChunk || !canCompressResponse(res)) {
        decided = true;
        bypassed = true;
        restoreRawMethods();
        flushWriteHead();
        return originalEnd(resolvedChunk, resolvedEncoding, resolvedCallback);
      }

      const buffer = toBuffer(resolvedChunk, resolvedEncoding);
      if (buffer.length < threshold) {
        decided = true;
        bypassed = true;
        restoreRawMethods();
        flushWriteHead();
        return originalEnd(buffer, resolvedCallback);
      }

      decided = true;
      restoreRawMethods();

      compressBuffer(encoding, buffer, (error, compressed) => {
        if (res.writableEnded || res.destroyed) {
          return;
        }

        if (error || compressed.length >= buffer.length) {
          flushWriteHead();
          originalEnd(buffer, resolvedCallback);
          return;
        }

        appendVaryHeader(res, 'Accept-Encoding');
        weakenStrongEtag(res);
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Content-Length', compressed.length);
        flushWriteHead();
        originalEnd(compressed, resolvedCallback);
      });

      return res;
    };

    next();
  };
}

module.exports = {
  createCompressionMiddleware,
  parseAcceptEncoding,
  isCompressibleContentType
};
