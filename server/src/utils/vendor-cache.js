const DEFAULT_TTL_MS = 10 * 60 * 1000; // Default TTL: 10 minutes
const DEFAULT_MAX_SIZE = 5000;

class VendorCache {
  constructor(ttlMs = DEFAULT_TTL_MS, maxSize = DEFAULT_MAX_SIZE) {
    this.cache = new Map();
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
  }

  _getKey(orgId, normalizedVendor) {
    return `${orgId}:${normalizedVendor}`;
  }

  get(orgId, normalizedVendor) {
    const key = this._getKey(orgId, normalizedVendor);
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return null;
    }

    // Refresh LRU order on cache hit
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(orgId, normalizedVendor, vendorId) {
    const key = this._getKey(orgId, normalizedVendor);
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
      const now = Date.now();
      for (const [candidateKey, candidate] of this.cache) {
        if (now > candidate.expiry) {
          this.cache.delete(candidateKey);
        }
        if (this.cache.size < this.maxSize) {
          break;
        }
      }

      if (this.cache.size >= this.maxSize) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
    }

    this.cache.set(key, {
      value: vendorId,
      expiry: Date.now() + this.ttlMs
    });
  }

  delete(orgId, normalizedVendor) {
    const key = this._getKey(orgId, normalizedVendor);
    this.cache.delete(key);
  }

  clear() {
    this.cache.clear();
  }
}

const vendorCache = new VendorCache();
vendorCache.VendorCache = VendorCache;

module.exports = vendorCache;
