const https = require('https');
const db = require('../database');

let cache = {};
let lastFetchTime = {};
const TTL = 7 * 24 * 60 * 60 * 1000; // 7 Days persistent cache

function getCachedData(key) {
    return new Promise((resolve) => {
        db.get("SELECT data, expires_at FROM api_cache WHERE cache_key = ?", [key], (err, row) => {
            if (row && new Date(row.expires_at) > new Date()) {
                try { resolve(JSON.parse(row.data)); } catch(e) { resolve(null); }
            } else {
                resolve(null);
            }
        });
    });
}

function setCachedData(key, data) {
    const expiresAt = new Date(Date.now() + TTL).toISOString();
    db.run("INSERT OR REPLACE INTO api_cache (cache_key, data, expires_at) VALUES (?, ?, ?)", [key, JSON.stringify(data), expiresAt]);
}

function httpsGet(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                return reject(new Error(`Status Code: \${res.statusCode}`));
            }
            let data = [];
            res.on('data', chunk => data.push(chunk));
            res.on('end', () => resolve(JSON.parse(Buffer.concat(data).toString())));
        });
        
        req.on('error', reject);
        req.setTimeout(15000, () => {
            req.destroy();
            reject(new Error('Request Timeout'));
        });
    });
}

async function fetchLatestMovies(language = "all") {
    // Force restricted language set (Malayalam priority 1, English priority 2)
    const allowed = ['malayalam', 'english'];
    let targetLang = language.toLowerCase();
    if (targetLang === 'all' || !allowed.includes(targetLang)) targetLang = 'malayalam';

    const langKey = 'latest_movies_' + targetLang;
    
    // 1. Check DB Cache first
    const dbCache = await getCachedData(langKey);
    if (dbCache) return dbCache;
    
    // 2. Check Memory Cache
    if (cache[langKey] && (Date.now() - (lastFetchTime[langKey] || 0) < 3600000)) {
        return cache[langKey];
    }
    
    try {
        const url = 'https://api.tvmaze.com/shows';
        const data = await httpsGet(url);
        let rawList = Array.isArray(data) ? data : [];
        
        let filtered = [];
        if (targetLang === 'malayalam') {
            filtered = rawList.filter(m => (m.language || '').toLowerCase() === 'malayalam');
            if (filtered.length < 5) {
                const searchRes = await searchExternal('malayalam');
                filtered = searchRes;
            }
        } else {
            filtered = rawList.filter(m => (m.language || '').toLowerCase() === 'english');
        }

        const normalized = filtered.slice(0, 60).map(m => ({
            title: m.name || m.title || 'Unknown Title',
            poster: (m.image && (m.image.original || m.image.medium)) || m.poster || 'https://via.placeholder.com/150x225?text=No+Poster',
            tmdbId: (m.externals && m.externals.imdb) || m.tmdbId || '',
            type: 'tv'
        }));
        
        cache[langKey] = normalized;
        lastFetchTime[langKey] = Date.now();
        setCachedData(langKey, normalized); // Save to DB
        return normalized;
    } catch (e) {
        console.error('TVMaze Fetch Error:', e.message);
        return cache[langKey] || [];
    }
}

async function fetchMdbList() {
    const cacheKey = 'mdblist_user';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;

    if (cache[cacheKey] && (Date.now() - (lastFetchTime[cacheKey] || 0) < 3600000)) return cache[cacheKey];

    try {
        const apiKey = process.env.MDBLIST_API_KEY || '';
        if (!apiKey) return [];
        
        let url = `https://api.mdblist.com/lists/user?apikey=${apiKey}&sort=ranked&unified=true`;
        const data = await httpsGet(url);
        
        const normalized = (Array.isArray(data) ? data : []).map(m => ({
            title: m.title || 'Unknown Title',
            poster: m.poster || (m.tmdb ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : 'https://via.placeholder.com/150x225?text=No+Poster'),
            tmdbId: m.tmdb || m.tmdb_id || m.id || ''
        }));
        
        cache[cacheKey] = normalized;
        lastFetchTime[cacheKey] = Date.now();
        return cache[cacheKey];
    } catch (e) {
        console.error('MDBList Fetch Error:', e.message);
        return cache[cacheKey] || [];
    }
}

async function fetchMovieGlu() {
    const cacheKey = 'movieglu_cinema';
    if (cache[cacheKey] && (Date.now() - (lastFetchTime[cacheKey] || 0) < TTL)) return cache[cacheKey];

    try {
        const apiKey = process.env.MOVIEGLU_KEY || '';
        const auth = process.env.MOVIEGLU_AUTH || '';
        const client = process.env.MOVIEGLU_CLIENT || 'UMMB';
        
        if (!apiKey || !auth) return [];

        const now = new Date().toISOString();
        // Increase n to 30 to show much more cinema highlights
        const url = 'https://api-gate2.movieglu.com/filmsNowShowing/?n=30';
        
        // Requested Cinema Titles
        const requestedCinema = [
            "Raiders of the Lost Ark", "The Martian", "There Will Be Blood", 
            "From Dusk Till Dawn", "The Adventures of Priscilla, Queen of the Desert", 
            "Stargate", "The English Patient"
        ];

        return new Promise((resolve, reject) => {
            const req = https.get(url, {
                headers: {
                    'client': client,
                    'x-api-key': apiKey,
                    'authorization': auth,
                    'territory': 'XX',
                    'api-version': 'v201',
                    'geolocation': '-22.0;14.0',
                    'device-datetime': now
                }
            }, (res) => {
                if (res.statusCode !== 200) {
                    return resolve([]);
                }
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        let films = json.films || [];
                        
                        // Note: MovieGlu might not have all old requested films currently showing, 
                        // but we prioritize them if they are in the response.
                        const prioritized = films.filter(f => {
                            return requestedCinema.some(rc => (f.film_name || '').toLowerCase().includes(rc.toLowerCase()));
                        });
                        const others = films.filter(f => !prioritized.includes(f));
                        const combined = [...prioritized, ...others];

                        const normalized = combined.map(f => ({
                            title: f.film_name || 'Unknown',
                            poster: (f.images && f.images.poster && f.images.poster['1'] && f.images.poster['1'].medium && f.images.poster['1'].medium.film_image) || 'https://via.placeholder.com/150x225?text=No+Poster',
                            tmdbId: f.imdb_id || (f.external_ids && f.external_ids.imdb_id) || '',
                            type: 'movie'
                        }));
                        cache[cacheKey] = normalized;
                        lastFetchTime[cacheKey] = Date.now();
                        resolve(normalized);
                    } catch(e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(5000, () => { req.destroy(); resolve([]); });
        });
        
        setCachedData(cacheKey, normalized);
        return normalized;
    } catch (e) {
        return [];
    }
}

const fallbackDiscovery = {
    trending: [
        { title: "True Detective", poster: "https://static.tvmaze.com/uploads/images/original_untouched/495/1238914.jpg", tmdbId: "tt2356777", type: "tv" },
        { title: "Fargo", poster: "https://static.tvmaze.com/uploads/images/original_untouched/484/1211025.jpg", tmdbId: "tt2802142", type: "tv" },
        { title: "Manjummel Boys", poster: "https://via.placeholder.com/500x750?text=Manjummel+Boys", tmdbId: "tt29340570", type: "movie" },
        { title: "Aavesham", poster: "https://via.placeholder.com/500x750?text=Aavesham", tmdbId: "tt31575772", type: "movie" },
        { title: "The Boys", poster: "https://static.tvmaze.com/uploads/images/original_untouched/505/1262963.jpg", tmdbId: "tt1190634", type: "tv" }
    ],
    latest: [
        { title: "Shogun", poster: "https://static.tvmaze.com/uploads/images/original_untouched/497/1244349.jpg", tmdbId: "tt2788316", type: "tv", year: "2024" },
        { title: "Fallout", poster: "https://static.tvmaze.com/uploads/images/original_untouched/505/1263056.jpg", tmdbId: "tt12637874", type: "tv", year: "2024" },
        { title: "Premalu", poster: "https://via.placeholder.com/500x750?text=Premalu", tmdbId: "tt29302660", type: "movie", year: "2024" }
    ]
};

async function fetchDiscoveryData() {
    const cacheKey = 'tvmaze_discovery_v4';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;

    if (cache[cacheKey] && (Date.now() - (lastFetchTime[cacheKey] || 0) < 3600000)) return cache[cacheKey];

    try {
        const url = 'https://api.tvmaze.com/shows';
        const data = await Promise.race([
            httpsGet(url),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 10000))
        ]);
        const rawList = Array.isArray(data) ? data : [];

        // 1. Malayalam content
        let malayalamContent = rawList.filter(m => (m.language || '').toLowerCase() === 'malayalam');
        if (malayalamContent.length < 3) {
            try {
                const malSearchRes = await httpsGet('https://api.tvmaze.com/search/shows?q=malayalam');
                const malFromSearch = (Array.isArray(malSearchRes) ? malSearchRes : []).map(i => i.show);
                malayalamContent = [...new Set([...malayalamContent, ...malFromSearch])];
            } catch (e) { /* ignore */ }
        }

        const englishContent = rawList.filter(m => (m.language || '').toLowerCase() === 'english');
        const restricted = [...malayalamContent, ...englishContent];

        if (restricted.length === 0) throw new Error('No content found');

        const trending = restricted
            .sort((a,b) => (b.weight || 0) - (a.weight || 0))
            .slice(0, 40)
            .map(m => ({
                title: m.name || 'Unknown',
                poster: (m.image && m.image.original) || 'https://via.placeholder.com/150x225?text=No+Poster',
                tmdbId: (m.externals && m.externals.imdb) || '',
                type: 'tv'
            }));

        const latest = restricted
            .filter(m => m.premiered)
            .sort((a,b) => new Date(b.premiered) - new Date(a.premiered))
            .slice(0, 40)
            .map(m => ({
                title: m.name || 'Unknown',
                poster: (m.image && m.image.original) || 'https://via.placeholder.com/150x225?text=No+Poster',
                tmdbId: (m.externals && m.externals.imdb) || '',
                type: 'tv',
                year: m.premiered ? m.premiered.split('-')[0] : ''
            }));

        const result = { trending, latest };
        cache[cacheKey] = result;
        lastFetchTime[cacheKey] = Date.now();
        setCachedData(cacheKey, result);
        return result;
    } catch (e) {
        console.error('Discovery Fetch Error (falling back):', e.message);
        return fallbackDiscovery;
    }
}

async function fetchTrending() {
    const data = await fetchDiscoveryData();
    return data.trending;
}

async function fetchLatestReleases() {
    const data = await fetchDiscoveryData();
    return data.latest;
}

async function fetchTMDBDiscover(type, params) {
    try {
        const apiKey = process.env.TMDB_API_KEY;
        if (!apiKey) return [];
        let url = `https://api.themoviedb.org/3/discover/${type}?api_key=${apiKey}&language=en-US&${params}`;
        return new Promise((resolve) => {
            const req = https.get(url, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const results = (json.results || []).slice(0, 20);
                        const normalized = results.map(m => ({
                            title: m.title || m.name || 'TMDB Title',
                            poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : 'https://via.placeholder.com/150x225?text=No+Poster',
                            tmdbId: m.id.toString(),
                            type: type,
                            year: (m.release_date || m.first_air_date || '').split('-')[0]
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(5000, () => { req.destroy(); resolve([]); });
        });
    } catch(e) { return []; }
}

async function fetchOTTDiscovery() {
    const cacheKey = 'tmdb_ott_v1';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;
    
    // Fetch global popular modern movies
    const data = await fetchTMDBDiscover('movie', 'sort_by=popularity.desc&primary_release_date.gte=2023-01-01');
    setCachedData(cacheKey, data);
    return data;
}

async function searchOTT(query) {
    try {
        const apiKey = process.env.OTT_RAPIDAPI_KEY;
        const host = process.env.OTT_RAPIDAPI_HOST;
        if (!apiKey || !host) return [];

        const options = {
            hostname: host,
            path: `/search?title=${encodeURIComponent(query)}`,
            headers: {
                'x-rapidapi-key': apiKey,
                'x-rapidapi-host': host
            }
        };

        return new Promise((resolve) => {
            const req = https.get(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const results = Array.isArray(json) ? json : (json.results || []);
                        const normalized = results.map(m => ({
                            title: m.title || 'OTT Title',
                            poster: (m.imageurl && m.imageurl[0]) || 'https://via.placeholder.com/150x225?text=OTT+Direct',
                            tmdbId: m.imdbid || '',
                            type: m.type === 'movie' ? 'movie' : 'tv'
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(8000, () => { req.destroy(); resolve([]); });
        });
    } catch (e) { return []; }
}

async function fetchNetflixDiscovery() {
    const cacheKey = 'tmdb_netflix_v1';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;
    
    // Netflix watch provider network is 213 for TV shows
    const data = await fetchTMDBDiscover('tv', 'sort_by=popularity.desc&with_networks=213');
    setCachedData(cacheKey, data);
    return data;
}

async function searchNetflix(query) {
    try {
        const apiKey = process.env.OTT_RAPIDAPI_KEY;
        const host = process.env.NETFLIX_RAPIDAPI_HOST;
        if (!apiKey || !host) return [];

        const options = {
            hostname: host,
            path: `/search/?query=${encodeURIComponent(query)}&offset=0&limit=10`,
            headers: {
                'x-rapidapi-key': apiKey,
                'x-rapidapi-host': host
            }
        };

        return new Promise((resolve) => {
            const req = https.get(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const titles = json.titles || json.results || [];
                        const normalized = titles.map(m => ({
                            title: m.title || 'Netflix Result',
                            poster: (m.jawSummary && m.jawSummary.backgroundImage && m.jawSummary.backgroundImage.url) || (m.imageurl && m.imageurl[0]) || 'https://via.placeholder.com/150x225?text=Netflix',
                            tmdbId: m.imdbid || m.id || '',
                            type: m.type || 'movie'
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(8000, () => { req.destroy(); resolve([]); });
        });
    } catch (e) { return []; }
}

async function fetchStreamingDiscovery() {
    const cacheKey = 'tmdb_streaming_prime_v1';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;
    
    // Prime watch provider 119 and Disney+ 337
    const data = await fetchTMDBDiscover('movie', 'sort_by=popularity.desc&with_watch_providers=119|337&watch_region=US');
    const enriched = data.map(m => ({...m, service: 'Premium', expiring: false}));
    setCachedData(cacheKey, enriched);
    return enriched;
}

async function searchStreamingTitle(query) {
    try {
        const apiKey = process.env.OTT_RAPIDAPI_KEY;
        const host = process.env.STREAMING_RAPIDAPI_HOST;
        if (!apiKey || !host) return [];

        const options = {
            hostname: host,
            path: `/shows/search/title?title=${encodeURIComponent(query)}&country=us`,
            headers: {
                'x-rapidapi-key': apiKey,
                'x-rapidapi-host': host
            }
        };

        return new Promise((resolve) => {
            const req = https.get(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const shows = Array.isArray(json) ? json : [];
                        const normalized = shows.map(m => ({
                            title: m.title || 'Streaming Result',
                            poster: (m.imageSet && m.imageSet.verticalPoster && m.imageSet.verticalPoster.w240) || 'https://via.placeholder.com/150x225?text=Stream',
                            tmdbId: m.imdbId || m.tmdbId || '',
                            type: m.itemType || 'movie',
                            streamingUrl: m.streamingOptions && m.streamingOptions.us && m.streamingOptions.us[0] && m.streamingOptions.us[0].link
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(8000, () => { req.destroy(); resolve([]); });
        });
    } catch (e) { return []; }
}

async function searchTMDB(query, includeAdult = false) {
    try {
        const apiKey = process.env.TMDB_API_KEY;
        if (!apiKey) return [];
        
        const url = `https://api.themoviedb.org/3/search/multi?api_key=${apiKey}&query=${encodeURIComponent(query)}&language=en-US&page=1&include_adult=${includeAdult}`;
        
        return new Promise((resolve) => {
            const req = https.get(url, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const results = json.results || [];
                        const normalized = results.filter(m => m.media_type === 'movie' || m.media_type === 'tv').map(m => ({
                            title: m.title || m.name || 'Unknown',
                            poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : 'https://via.placeholder.com/150x225?text=No+Poster',
                            tmdbId: m.id.toString(),
                            type: m.media_type
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(5000, () => { req.destroy(); resolve([]); });
        });
    } catch (e) { return []; }
}

async function searchExternal(query, includeAdult = false) {
    if (!query || query.length < 2) return [];
    
    const cacheKey = `search_v2_\${query.toLowerCase()}_\${includeAdult}`;
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;

    try {
        // Parallel fetch for speed
        const [tmdbRes, tvMazeRes, ottRes, netflixRes, streamingRes] = await Promise.all([
            searchTMDB(query, includeAdult).catch(() => []),
            httpsGet(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`).catch(() => []),
            searchOTT(query).catch(() => []), 
            searchNetflix(query).catch(() => []),
            searchStreamingTitle(query).catch(() => [])
        ]);
        
        const mazeFiltered = (Array.isArray(tvMazeRes) ? tvMazeRes : [])
            .map(item => item.show)
            .filter(m => {
                const lang = (m.language || '').toLowerCase();
                // Broaden results: Priority for Malayalam/English, but allow anything if query is long/specific
                if (query && query.length > 5) return true;
                return lang === 'malayalam' || lang === 'english' || (query && query.toLowerCase().includes('malayalam'));
            })
            .map(m => ({
                title: m.name || 'Unknown Title',
                poster: (m.image && (m.image.original || m.image.medium)) || 'https://via.placeholder.com/150x225?text=No+Poster',
                tmdbId: (m.externals && m.externals.imdb) || '',
                type: 'tv'
            }));

        // Merge and deduplicate by title
        const combined = [...tmdbRes, ...mazeFiltered, ...ottRes, ...netflixRes, ...streamingRes];
        
        // Remove duplicates and entries without posters
        const unique = [];
        const seen = new Set();
        combined.forEach(m => {
            const slug = (m.title || '').toLowerCase().trim();
            if (slug && !seen.has(slug)) {
                seen.add(slug);
                unique.push(m);
            }
        });
        
        setCachedData(cacheKey, unique);
        return unique;
    } catch (e) {
        console.error('Search External Error:', e.message);
        return [];
    }
}

async function fetchHBOMax() {
    const cacheKey = 'tmdb_hbo_v1';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;
    
    // HBO provider network is 49
    const data = await fetchTMDBDiscover('tv', 'sort_by=popularity.desc&with_networks=49');
    setCachedData(cacheKey, data);
    return data;
}

async function fetchRecommendations(tmdbId, type = 'movie') {
    if (!tmdbId) return [];
    try {
        const apiKey = process.env.TMDB_API_KEY;
        if (!apiKey) return [];
        const url = `https://api.themoviedb.org/3/${type}/${tmdbId}/recommendations?api_key=${apiKey}&language=en-US&page=1`;
        
        return new Promise((resolve) => {
            const req = https.get(url, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        const results = (json.results || []).slice(0, 15);
                        const normalized = results.map(m => ({
                            title: m.title || m.name || 'Recommended',
                            poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : 'https://via.placeholder.com/150x225?text=No+Poster',
                            tmdbId: m.id.toString(),
                            type: type
                        }));
                        resolve(normalized);
                    } catch (e) { resolve([]); }
                });
            });
            req.on('error', () => resolve([]));
            req.setTimeout(5000, () => { req.destroy(); resolve([]); });
        });
    } catch (e) { return []; }
}

async function fetchMalayalamLatest() {
    const cacheKey = 'malayalam_2024_2025';
    const dbCache = await getCachedData(cacheKey);
    if (dbCache) return dbCache;

    try {
        const apiKey = process.env.TMDB_API_KEY;
        if (!apiKey) return [];
        
        // Discover Malayalam movies from 2024-2025
        const url = `https://api.themoviedb.org/3/discover/movie?api_key=${apiKey}&with_original_language=ml&sort_by=primary_release_date.desc&primary_release_year=2024&include_adult=false&page=1`;
        const res = await httpsGet(url);
        const results = (res.results || []).slice(0, 20);
        
        const normalized = results.map(m => ({
            title: m.title || m.name || 'Malayalam Movie',
            poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : 'https://via.placeholder.com/150x225?text=Malayalam',
            tmdbId: m.id.toString(),
            type: 'movie'
        }));

        setCachedData(cacheKey, normalized);
        return normalized;
    } catch (e) {
        console.error("Malayalam Fetch Error:", e);
        return [];
    }
}

module.exports = {
    fetchLatestMovies,
    fetchMdbList,
    fetchMovieGlu,
    fetchTrending,
    fetchLatestReleases,
    searchExternal,
    fetchHBOMax,
    fetchOTTDiscovery,
    fetchNetflixDiscovery,
    fetchStreamingDiscovery,
    fetchRecommendations,
    fetchMalayalamLatest
};
