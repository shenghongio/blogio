(function () {
    var root = document.querySelector('[data-home-carousel]');
    if (!root) return;

    var indicators = Array.prototype.slice.call(root.querySelectorAll('[data-home-indicator]'));
    var eyebrow = root.querySelector('[data-home-eyebrow]');
    var suffix = root.querySelector('[data-home-suffix]');
    var description = root.querySelector('[data-home-description]');
    var tags = root.querySelector('[data-home-tags]');
    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (!indicators.length || !eyebrow || !suffix || !description || !tags) return;

    var interval = 4500;
    var activeIndex = 0;
    var timer = null;
    var transitionTimer = null;
    var startedAt = 0;
    var remaining = interval;
    var hoverPaused = false;
    var focusPaused = false;

    function isPaused() {
        return hoverPaused || focusPaused || reducedMotion.matches;
    }

    function clearTimer(preserveRemaining) {
        if (timer === null) return;
        window.clearTimeout(timer);
        timer = null;
        if (preserveRemaining && startedAt) {
            remaining = Math.max(0, remaining - (Date.now() - startedAt));
        }
        startedAt = 0;
    }

    function schedule(reset) {
        if (reset) remaining = interval;
        if (timer !== null || isPaused()) return;

        startedAt = Date.now();
        timer = window.setTimeout(function () {
            timer = null;
            startedAt = 0;
            remaining = interval;
            showSlide((activeIndex + 1) % indicators.length);
        }, remaining);
    }

    function updatePauseState() {
        var paused = isPaused();
        root.classList.toggle('is-paused', paused);
        if (paused) {
            clearTimer(true);
        } else {
            schedule(false);
        }
    }

    function restartProgress(index) {
        var indicator = indicators[index];
        indicator.classList.remove('is-active');
        void indicator.offsetWidth;
        indicator.classList.add('is-active');
    }

    function showSlide(index) {
        if (transitionTimer !== null) {
            window.clearTimeout(transitionTimer);
            transitionTimer = null;
        }
        clearTimer(false);
        remaining = interval;

        var indicator = indicators[index];
        root.classList.add('is-changing');

        transitionTimer = window.setTimeout(function () {
            eyebrow.textContent = indicator.getAttribute('data-eyebrow') || '';
            suffix.textContent = indicator.getAttribute('data-suffix') || '';
            description.textContent = indicator.getAttribute('data-description') || '';
            tags.replaceChildren();
            (indicator.getAttribute('data-tags') || '').split('|').forEach(function (tag) {
                if (!tag) return;
                var item = document.createElement('li');
                item.textContent = tag;
                tags.appendChild(item);
            });

            indicators.forEach(function (item, itemIndex) {
                var active = itemIndex === index;
                item.classList.toggle('is-active', active);
                item.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            activeIndex = index;
            root.classList.remove('is-changing');
            transitionTimer = null;
            schedule(false);
        }, 180);
    }

    indicators.forEach(function (indicator, index) {
        indicator.addEventListener('click', function () {
            if (index === activeIndex && transitionTimer === null) {
                clearTimer(false);
                restartProgress(activeIndex);
                schedule(true);
                return;
            }
            showSlide(index);
        });
    });

    root.addEventListener('mouseenter', function () {
        hoverPaused = true;
        updatePauseState();
    });

    root.addEventListener('mouseleave', function () {
        hoverPaused = false;
        updatePauseState();
    });

    root.addEventListener('focusin', function () {
        focusPaused = true;
        updatePauseState();
    });

    root.addEventListener('focusout', function (event) {
        if (event.relatedTarget && root.contains(event.relatedTarget)) return;
        focusPaused = false;
        updatePauseState();
    });

    var onMotionPreferenceChange = function () {
        updatePauseState();
    };

    if (reducedMotion.addEventListener) {
        reducedMotion.addEventListener('change', onMotionPreferenceChange);
    } else if (reducedMotion.addListener) {
        reducedMotion.addListener(onMotionPreferenceChange);
    }

    schedule(false);
})();
