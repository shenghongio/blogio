(function () {
    var root = document.querySelector('[data-sort-root]');
    if (!root) return;

    var target = document.querySelector('[data-sort-target]');
    if (!target) return;

    function applySort(order) {
        var groups = target.querySelectorAll('.article-cat-body');
        groups.forEach(function (body) {
            var rows = Array.prototype.slice.call(body.querySelectorAll('.article-row'));
            rows.sort(function (a, b) {
                var ta = parseInt(a.getAttribute('data-ts'), 10) || 0;
                var tb = parseInt(b.getAttribute('data-ts'), 10) || 0;
                return order === 'date-asc' ? ta - tb : tb - ta;
            });
            rows.forEach(function (row) {
                body.appendChild(row);
            });
        });
    }

    root.addEventListener('click', function (e) {
        var btn = e.target.closest('.article-sort-btn');
        if (!btn) return;
        var order = btn.getAttribute('data-sort');
        root.querySelectorAll('.article-sort-btn').forEach(function (b) {
            b.classList.toggle('is-active', b === btn);
        });
        applySort(order);
    });
})();

(function () {
    var nav = document.querySelector('[data-cat-nav]');
    var panes = document.querySelector('[data-cat-panes]');
    if (!nav || !panes) return;

    function activateCategories(slugs) {
        var tabs = Array.prototype.slice.call(nav.querySelectorAll('.article-cat-tab'));
        var matchingTabs = tabs.filter(function (tab) {
            return slugs.indexOf(tab.getAttribute('data-cat-slug')) !== -1;
        });
        var allCategories = matchingTabs.length === 0;
        var selectedSlugs = matchingTabs.map(function (tab) {
            return tab.getAttribute('data-cat-slug');
        });

        tabs.forEach(function (tab) {
            var active = allCategories
                ? tab.getAttribute('data-cat') === 'all'
                : selectedSlugs.indexOf(tab.getAttribute('data-cat-slug')) !== -1;
            tab.classList.toggle('is-active', active);
        });
        panes.querySelectorAll('.article-cat-group').forEach(function (pane) {
            var active = allCategories
                ? pane.getAttribute('data-cat-pane') === 'all'
                : selectedSlugs.indexOf(pane.getAttribute('data-cat-slug')) !== -1;
            pane.classList.toggle('is-active', active);
        });
        panes.scrollTop = 0;
    }

    nav.addEventListener('click', function (e) {
        var tab = e.target.closest('.article-cat-tab');
        if (!tab) return;
        var slug = tab.getAttribute('data-cat-slug');
        if (!slug) {
            activateCategories([]);
            return;
        }
        activateCategories([slug]);
    });

    var params = new URLSearchParams(window.location.search);
    var requestedCategories = params.get('categories') || params.get('category');
    if (requestedCategories) {
        activateCategories(requestedCategories.split(',').map(function (slug) {
            return slug.trim();
        }).filter(Boolean));
    }
})();