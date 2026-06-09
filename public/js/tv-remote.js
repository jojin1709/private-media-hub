/**
 * Jojin Stream TV Remote Navigation Engine
 * Handles D-PAD navigation for Amazon Fire TV and Android TV
 */

document.addEventListener('keydown', function(e) {
    const focusableElements = 'a, button, input, [tabindex="0"], .movie-card';
    const elements = Array.from(document.querySelectorAll(focusableElements)).filter(el => {
        return el.offsetWidth > 0 && el.offsetHeight > 0 && el.id !== 'profile-modal';
    });

    let current = document.activeElement;
    if (!elements.includes(current)) {
        // If nothing focused, focus the first movie card or link
        if (elements.length > 0) elements[0].focus();
        return;
    }

    const index = elements.indexOf(current);
    const rect = current.getBoundingClientRect();
    let nextIndex = -1;

    switch(e.key) {
        case 'ArrowRight':
            nextIndex = findNearest(elements, rect, 'right');
            break;
        case 'ArrowLeft':
            nextIndex = findNearest(elements, rect, 'left');
            break;
        case 'ArrowDown':
            nextIndex = findNearest(elements, rect, 'down');
            break;
        case 'ArrowUp':
            nextIndex = findNearest(elements, rect, 'up');
            break;
        case 'Enter':
            current.click();
            break;
    }

    if (nextIndex !== -1) {
        elements[nextIndex].focus();
        elements[nextIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
        e.preventDefault();
    }
});

function findNearest(elements, currentRect, direction) {
    let nearestIndex = -1;
    let minDistance = Infinity;

    const curX = currentRect.left + currentRect.width / 2;
    const curY = currentRect.top + currentRect.height / 2;

    elements.forEach((el, i) => {
        if (el === document.activeElement) return;

        const rect = el.getBoundingClientRect();
        const elX = rect.left + rect.width / 2;
        const elY = rect.top + rect.height / 2;

        const dx = elX - curX;
        const dy = elY - curY;

        let isValid = false;
        if (direction === 'right' && dx > 10 && Math.abs(dy) < Math.abs(dx)) isValid = true;
        if (direction === 'left' && dx < -10 && Math.abs(dy) < Math.abs(dx)) isValid = true;
        if (direction === 'down' && dy > 10 && Math.abs(dx) < Math.abs(dy)) isValid = true;
        if (direction === 'up' && dy < -10 && Math.abs(dx) < Math.abs(dy)) isValid = true;

        if (isValid) {
            const distance = Math.sqrt(dx*dx + dy*dy);
            if (distance < minDistance) {
                minDistance = distance;
                nearestIndex = i;
            }
        }
    });

    return nearestIndex;
}

// Ensure first element is focused on load for TV
window.addEventListener('load', () => {
    setTimeout(() => {
        const first = document.querySelector('.movie-card, a.bg-primary');
        if (first) first.focus();
    }, 1000);
});
