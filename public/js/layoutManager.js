document.addEventListener('DOMContentLoaded', function() {
    const mainContent = document.querySelector('#content-wrapper');
    const viewMode = localStorage.getItem('jojinstream_layout') || 'grid'; // Default to grid as requested
    
    applyLayout(viewMode);

    window.toggleView = function(mode) {
        localStorage.setItem('jojinstream_layout', mode);
        applyLayout(mode);
    };

    function applyLayout(mode) {
        if (!mainContent) return;
        
        const gridBtn = document.getElementById('btn-view-grid');
        const listBtn = document.getElementById('btn-view-list');

        if (mode === 'grid') {
            mainContent.classList.remove('view-mode-rows');
            mainContent.classList.add('view-mode-grid');
            if (gridBtn) gridBtn.classList.add('view-toggle-active');
            if (listBtn) listBtn.classList.remove('view-toggle-active');
        } else {
            mainContent.classList.remove('view-mode-grid');
            mainContent.classList.add('view-mode-rows');
            if (listBtn) listBtn.classList.add('view-toggle-active');
            if (gridBtn) gridBtn.classList.remove('view-toggle-active');
        }
    }
});
