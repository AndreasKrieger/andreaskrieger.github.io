/**
 * Andreas Krieger — Personal Website Scripts
 * Features:
 * 1. Live Age Calculator from Birthday (2003-01-12)
 * 2. Dynamic Copyright Year
 * 3. Accordion / Expandable Cards Handler
 * 4. Legal Impressum & Privacy Modal Handler
 * 5. Screenshot Lightbox Zoom
 * 6. Mouse Spotlight Lighting Engine
 * 7. Interactive Design Lab: Layout Switcher (1 - 5)
 * 8. Interactive Design Lab: Typo Switcher (blueprint, tech, cursive)
 * 9. Multi-Shot Tab Switcher for Layout 2
 */

document.addEventListener('DOMContentLoaded', () => {
    // 1. Live Age Calculation (Birthday: January 12, 2003)
    const calculateAge = (birthDateString) => {
        const birthDate = new Date(birthDateString);
        const today = new Date();
        let age = today.getFullYear() - birthDate.getFullYear();
        const monthDiff = today.getMonth() - birthDate.getMonth();
        
        if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
            age--;
        }
        return age;
    };

    const ageElements = document.querySelectorAll('.live-age');
    const currentAge = calculateAge('2003-01-12');
    ageElements.forEach(el => {
        el.textContent = currentAge;
    });

    // 2. Dynamic Year in Footer
    const yearElement = document.getElementById('current-year');
    if (yearElement) {
        yearElement.textContent = new Date().getFullYear();
    }

    // 3. "Andis Welt" Typo-Fold Accordion Handlers
    const andisWeltItems = document.querySelectorAll('.ag5-item');
    andisWeltItems.forEach(item => {
        item.addEventListener('click', (e) => {
            if (e.target.closest('a') || e.target.closest('button')) return;
            const wasOpen = item.classList.contains('is-open');
            if (wasOpen) {
                item.classList.remove('is-open');
            } else {
                item.classList.add('is-open');
            }
        });
    });

    // 4. Legal Modal Handler
    const legalModal = document.getElementById('legal-modal');
    const openLegalBtn = document.getElementById('open-legal-modal');
    const closeLegalBtn = document.getElementById('close-legal-modal');

    let lastFocused = null;

    const openModal = () => {
        lastFocused = document.activeElement;
        legalModal.classList.add('active');
        legalModal.setAttribute('aria-hidden', 'false');
        if (closeLegalBtn) closeLegalBtn.focus();
    };

    const closeModal = () => {
        legalModal.classList.remove('active');
        legalModal.setAttribute('aria-hidden', 'true');
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
    };

    if (openLegalBtn && legalModal) {
        openLegalBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openModal();
        });
    }

    if (closeLegalBtn && legalModal) {
        closeLegalBtn.addEventListener('click', closeModal);
    }

    if (legalModal) {
        legalModal.addEventListener('click', (e) => {
            if (e.target === legalModal) closeModal();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && legalModal && legalModal.classList.contains('active')) {
            closeModal();
        }
    });

    // 5. BRAVEBOX-Screenshot vergrößern (Dynamisch für alle Layouts)
    const screenshotLightbox = document.getElementById('screenshot-lightbox');
    const screenshotLightboxClose = document.querySelector('.screenshot-lightbox-close');
    const lightboxImg = screenshotLightbox?.querySelector('img');

    document.addEventListener('click', (e) => {
        const zoomBtn = e.target.closest('.js-screenshot-zoom');
        if (zoomBtn && screenshotLightbox) {
            const innerImg = zoomBtn.querySelector('img');
            if (innerImg && lightboxImg) {
                lightboxImg.src = innerImg.src;
                lightboxImg.alt = innerImg.alt || 'BRAVEBOX Ansicht vergrößert';
            }
            screenshotLightbox.showModal();
        }
    });

    if (screenshotLightboxClose && screenshotLightbox) {
        screenshotLightboxClose.addEventListener('click', () => screenshotLightbox.close());
        screenshotLightbox.addEventListener('click', (e) => {
            if (e.target === screenshotLightbox) screenshotLightbox.close();
        });
    }

    // 6. Interactive Spotlight Lighting Engine
    const cards = document.querySelectorAll('.spotlight-card');
    cards.forEach(card => {
        card.addEventListener('mousemove', (e) => {
            const rect = card.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;

            card.style.setProperty('--mouse-x', `${x}px`);
            card.style.setProperty('--mouse-y', `${y}px`);
        });
    });
    // 7. Dev Auto-Reload on Localhost (Kein F5 mehr nötig!)
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        let lastModTime = null;
        setInterval(async () => {
            try {
                const res = await fetch(window.location.href, { method: 'HEAD', cache: 'no-store' });
                const lastMod = res.headers.get('last-modified');
                if (lastMod) {
                    const time = new Date(lastMod).getTime();
                    if (lastModTime && time > lastModTime) {
                        window.location.reload();
                    }
                    lastModTime = time;
                }
            } catch (e) {}
        }, 1200);
    }
});

