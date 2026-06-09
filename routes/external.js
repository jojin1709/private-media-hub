const express = require('express');
const router = express.Router();
const https = require('https');
const { fetchLatestMovies } = require('../utils/externalApi');

router.get('/movies', async (req, res) => {
    try {
        const lang = req.query.lang || "all";
        const movies = await fetchLatestMovies(lang);
        res.json(movies);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch external movies' });
    }
});

router.get('/tv/:id', (req, res) => {
    const id = req.params.id;
    const apiKey = process.env.TMDB_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'TMDB API key missing' });
    
    // We fetch the TV details which includes the 'seasons' array
    const url = `https://api.themoviedb.org/3/tv/${id}?api_key=${apiKey}&language=en-US`;
    
    https.get(url, (apiRes) => {
        let data = '';
        apiRes.on('data', chunk => data += chunk);
        apiRes.on('end', () => {
            try {
                const json = JSON.parse(data);
                if (json.success === false) {
                    return res.status(404).json({ error: json.status_message });
                }
                res.json({ seasons: json.seasons || [] });
            } catch (e) { 
                res.status(500).json({ error: 'Failed to parse TMDB response' }); 
            }
        });
    }).on('error', (err) => {
        res.status(500).json({ error: 'Network proxy error' });
    });
});

router.get('/ids/:type/:id', (req, res) => {
    const { type, id } = req.params;
    const apiKey = process.env.TMDB_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'TMDB API key missing' });

    const tmdbId = id.split('-')[0]; // Handle potential suffixed IDs
    const url = `https://api.themoviedb.org/3/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}/external_ids?api_key=${apiKey}`;

    https.get(url, (apiRes) => {
        let data = '';
        apiRes.on('data', chunk => data += chunk);
        apiRes.on('end', () => {
            try {
                const json = JSON.parse(data);
                res.json({ imdb_id: json.imdb_id || null });
            } catch (e) { res.status(500).json({ error: 'Parse error' }); }
        });
    }).on('error', () => res.status(500).json({ error: 'Network error' }));
});

module.exports = router;
