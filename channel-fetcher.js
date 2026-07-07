/**
 * channel-fetcher.js
 * ------------------
 * Fetches channel data from the same GitHub Gist used by the TV project.
 * Decrypts obfuscated stream URLs using the same algorithm as LivePlayer.js.
 */

// Decrypt: reverse the string, then base64 decode (mirrors the client-side atob logic)
function decrypt(str) {
  if (!str) return str;
  try {
    return Buffer.from(str.split('').reverse().join(''), 'base64').toString('utf-8');
  } catch {
    return str; // Return as-is if not encrypted
  }
}

// In-memory cache to avoid hammering GitHub API
let cachedData = null;
let cacheTimestamp = 0;
const CACHE_TTL = 60_000; // 60 seconds

/**
 * Fetch channels from GitHub Gist
 * @param {string} gistId - The public gist ID
 * @param {boolean} forceRefresh - Bypass cache
 * @returns {Promise<{channels: Array, proxies: Array}>}
 */
async function fetchChannels(gistId, forceRefresh = false) {
  const now = Date.now();

  // Return cached data if fresh
  if (!forceRefresh && cachedData && (now - cacheTimestamp) < CACHE_TTL) {
    return cachedData;
  }

  try {
    // Use raw GitHub content URL (CDN-cached, avoids API rate limits)
    const cacheBuster = Math.floor(now / 60000);
    const url = `https://gist.githubusercontent.com/raw/${gistId}/client_data.json?t=${cacheBuster}`;

    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Gist fetch failed: ${res.status} ${res.statusText}`);
    }

    const data = await res.json();

    // Process channels — decrypt URLs and filter (exclude only hidden)
    const channels = (data.channels || [])
      .filter(ch => ch.status !== 'hidden')
      .map(ch => ({
        id: ch.id,
        name: ch.name,
        altName: ch.altName || '',
        quality: ch.quality || 'SD',
        streamUrl: decrypt(ch.mpd) || ch.mpd, // Decrypt if encrypted, otherwise use raw
        keyId: decrypt(ch.keyId) || '',
        keyValue: decrypt(ch.keyValue) || '',
        proxyMode: ch.proxyMode || '',
      }));

    // Decrypt proxy URLs
    const proxies = (data.proxies || []).map(p => decrypt(p) || p);

    cachedData = { channels, proxies };
    cacheTimestamp = now;

    return cachedData;
  } catch (err) {
    console.error('❌ Failed to fetch channels:', err.message);
    // Return stale cache if available
    if (cachedData) {
      console.log('⚠️  Returning stale cached data');
      return cachedData;
    }
    return { channels: [], proxies: [] };
  }
}

/**
 * Get a specific channel by ID
 */
async function getChannel(gistId, channelId) {
  const { channels } = await fetchChannels(gistId);
  return channels.find(ch => ch.id === channelId) || null;
}

/**
 * Clear the cache (used by /refresh command)
 */
function clearCache() {
  cachedData = null;
  cacheTimestamp = 0;
}

module.exports = { fetchChannels, getChannel, clearCache, decrypt };
