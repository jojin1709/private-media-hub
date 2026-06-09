const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../database');
const router = express.Router();

router.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/admin/files');
    res.render('login', { error: null });
});

router.post('/login', (req, res) => {
    const { username, password } = req.body;
    db.get('SELECT * FROM admins WHERE username = ?', [username], (err, row) => {
        if (err) {
            console.error(err);
            return res.render('login', { error: 'Internal server error' });
        }
        if (!row) {
            return res.render('login', { error: 'Invalid username or password' });
        }
        
        const match = bcrypt.compareSync(password, row.password);
        if (match) {
            req.session.user = { id: row.id, username: row.username };
            return res.redirect('/admin/files');
        } else {
            return res.render('login', { error: 'Invalid username or password' });
        }
    });
});

router.get('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) console.error("Session destruction error:", err);
        res.redirect('/login');
    });
});

module.exports = router;
