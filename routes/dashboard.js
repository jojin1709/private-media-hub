const express = require('express');
const db = require('../database');
const { isAuthenticated } = require('../middleware/auth');
const router = express.Router();

router.use(isAuthenticated);

router.get('/', (req, res) => {
    db.all('SELECT * FROM notes ORDER BY created_at DESC', (err, rows) => {
        if (err) {
            console.error(err);
            return res.render('dashboard', { user: req.session.user, notes: [], error: 'Failed to load notes' });
        }
        res.render('dashboard', { user: req.session.user, notes: rows });
    });
});

router.post('/add', (req, res) => {
    const { target, vuln_type, payload, notes } = req.body;
    db.run(
        'INSERT INTO notes (target, vuln_type, payload, notes) VALUES (?, ?, ?, ?)',
        [target, vuln_type, payload, notes],
        (err) => {
            if (err) console.error(err);
            res.redirect('/admin/dashboard');
        }
    );
});

router.post('/edit/:id', (req, res) => {
    const { target, vuln_type, payload, notes } = req.body;
    db.run(
        'UPDATE notes SET target = ?, vuln_type = ?, payload = ?, notes = ? WHERE id = ?',
        [target, vuln_type, payload, notes, req.params.id],
        (err) => {
            if (err) console.error(err);
            res.redirect('/admin/dashboard');
        }
    );
});

router.post('/delete/:id', (req, res) => {
    db.run('DELETE FROM notes WHERE id = ?', [req.params.id], (err) => {
        if (err) console.error(err);
        res.redirect('/admin/dashboard');
    });
});

module.exports = router;
