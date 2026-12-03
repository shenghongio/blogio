(function () {
    'use strict';

    var rootSelector = '.post-content, .kt-markdown';
    var blockSelector = '.highlight';
    var scriptLoads = Object.create(null);
    var moduleLoads = Object.create(null);
    var shellFormatter;
    var goFormatter;
    var pythonFormatter;

    var loadScript = function (url) {
        if (scriptLoads[url]) return scriptLoads[url];

        var promise = new Promise(function (resolve, reject) {
            var script = document.createElement('script');
            script.src = url;
            script.async = true;
            script.onload = resolve;
            script.onerror = function () {
                script.remove();
                reject(new Error('Unable to load formatter asset: ' + url));
            };
            document.head.appendChild(script);
        });

        scriptLoads[url] = promise.catch(function (error) {
            delete scriptLoads[url];
            throw error;
        });
        return scriptLoads[url];
    };

    var loadModule = function (url) {
        if (!moduleLoads[url]) {
            moduleLoads[url] = import(url).catch(function (error) {
                delete moduleLoads[url];
                throw error;
            });
        }
        return moduleLoads[url];
    };

    var prettierBase = 'https://cdn.jsdelivr.net/npm/prettier@3.10.1/';
    var prettierPluginsByParser = {
        babel: ['babel', 'estree'],
        css: ['postcss'],
        json: ['babel'],
        typescript: ['typescript', 'estree'],
        yaml: ['yaml']
    };

    var loadPrettier = function (parser) {
        var pluginNames = prettierPluginsByParser[parser];
        if (!pluginNames) {
            return Promise.reject(new Error('Unsupported Prettier parser: ' + parser));
        }

        return loadScript(prettierBase + 'standalone.js').then(function () {
            return Promise.all(pluginNames.map(function (name) {
                return loadScript(prettierBase + 'plugins/' + name + '.js');
            }));
        }).then(function () {
            var plugins = pluginNames.map(function (name) {
                var plugin = window.prettierPlugins && window.prettierPlugins[name];
                if (!plugin) throw new Error('Prettier plugin failed to initialize: ' + name);
                return plugin;
            });
            return {
                format: function (source) {
                    return window.prettier.format(source, {
                        parser: parser,
                        plugins: plugins,
                        tabWidth: 2,
                        useTabs: false
                    });
                }
            };
        });
    };

    var getShellFormatter = function () {
        if (!shellFormatter) {
            var url = 'https://cdn.jsdelivr.net/npm/sh-syntax@0.8.7/lib/browser.js';
            shellFormatter = loadModule(url).then(function (formatter) {
                return formatter.init().then(function () {
                    return formatter;
                });
            }).catch(function (error) {
                shellFormatter = null;
                throw error;
            });
        }
        return shellFormatter;
    };

    var getGoFormatter = function () {
        if (!goFormatter) {
            var base = 'https://cdn.jsdelivr.net/npm/@wasm-fmt/gofmt@0.7.3/';
            goFormatter = loadModule(base + 'gofmt_web.js').then(function (formatter) {
                return formatter.default(base + 'gofmt.wasm').then(function () {
                    return formatter;
                });
            }).catch(function (error) {
                goFormatter = null;
                throw error;
            });
        }
        return goFormatter;
    };

    var getPythonFormatter = function () {
        if (!pythonFormatter) {
            var base = 'https://cdn.jsdelivr.net/npm/@astral-sh/ruff-wasm-web@0.17.6/';
            pythonFormatter = loadModule(base + 'ruff_wasm.js').then(function (formatter) {
                return formatter.default(base + 'ruff_wasm_bg.wasm').then(function () {
                    var workspace = new formatter.Workspace({
                        'line-length': 88,
                        'indent-width': 4,
                        format: {
                            'indent-style': 'space',
                            'quote-style': 'double'
                        }
                    }, formatter.PositionEncoding.UTF16);
                    return function (source) {
                        return workspace.format(source);
                    };
                });
            }).catch(function (error) {
                pythonFormatter = null;
                throw error;
            });
        }
        return pythonFormatter;
    };

    var prettierFormatter = function (parser) {
        return function (source) {
            return loadPrettier(parser).then(function (formatter) {
                return formatter.format(source);
            });
        };
    };

    var formatterByLanguage = {
        bash: { format: function (source) { return getShellFormatter().then(function (formatter) { return formatter.print(source); }); }, highlight: 'bash' },
        css: { format: prettierFormatter('css'), highlight: 'css' },
        go: { format: function (source) { return getGoFormatter().then(function (formatter) { return formatter.format(source); }); }, highlight: 'go' },
        javascript: { format: prettierFormatter('babel'), highlight: 'javascript' },
        js: { format: prettierFormatter('babel'), highlight: 'javascript' },
        jsx: { format: prettierFormatter('babel'), highlight: 'javascript' },
        json: { format: prettierFormatter('json'), highlight: 'json' },
        python: { format: function (source) { return getPythonFormatter().then(function (format) { return format(source); }); }, highlight: 'python' },
        py: { format: function (source) { return getPythonFormatter().then(function (format) { return format(source); }); }, highlight: 'python' },
        sh: { format: function (source) { return getShellFormatter().then(function (formatter) { return formatter.print(source); }); }, highlight: 'bash' },
        shell: { format: function (source) { return getShellFormatter().then(function (formatter) { return formatter.print(source); }); }, highlight: 'bash' },
        ts: { format: prettierFormatter('typescript'), highlight: 'typescript' },
        typescript: { format: prettierFormatter('typescript'), highlight: 'typescript' },
        yaml: { format: prettierFormatter('yaml'), highlight: 'yaml' },
        yml: { format: prettierFormatter('yaml'), highlight: 'yaml' }
    };

    var formatCodeBlock = function (button, pre, code, language, status) {
        var formatter = formatterByLanguage[language.toLowerCase()];
        if (!formatter || !code) return;

        button.disabled = true;
        button.textContent = '格式化中';
        status.textContent = '正在浏览器本地格式化代码';

        formatter.format(code.textContent).then(function (formatted) {
            if (typeof formatted !== 'string') {
                throw new Error('Formatter returned a non-text result');
            }
            return loadScript('https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.11.1/highlight.min.js').then(function () {
                return formatted;
            });
        }).then(function (formatted) {
            if (!window.hljs) throw new Error('Syntax highlighter failed to initialize');
            var highlighted = window.hljs.highlight(formatted, {
                language: formatter.highlight,
                ignoreIllegals: true
            });
            code.innerHTML = highlighted.value;
            code.className = 'hljs language-' + formatter.highlight;
            button.textContent = '已格式化';
            status.textContent = '格式化完成；代码仅在本地浏览器处理';
            window.setTimeout(function () {
                button.textContent = '格式化';
                status.textContent = '';
            }, 1800);
        }).catch(function (error) {
            console.error('Unable to format code block', error);
            button.textContent = '格式化失败';
            status.textContent = '格式化失败：' + error.message;
            window.setTimeout(function () {
                button.textContent = '格式化';
                status.textContent = '';
            }, 3000);
        }).then(function () {
            button.disabled = false;
        });
    };

    var setCollapsed = function (wrapper, button, collapsed) {
        wrapper.classList.toggle('tutorial-code-block--collapsed', collapsed);
        button.textContent = collapsed ? '展开' : '折叠';
        button.setAttribute('aria-expanded', String(!collapsed));
        button.setAttribute('aria-label', collapsed ? '展开代码' : '折叠代码');
    };

    var copyText = function (text) {
        if (navigator.clipboard && window.isSecureContext) {
            return Promise.resolve().then(function () {
                return navigator.clipboard.writeText(text);
            });
        }

        return new Promise(function (resolve, reject) {
            var textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.setAttribute('readonly', '');
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            try {
                document.body.appendChild(textarea);
                textarea.select();
                if (!document.execCommand || !document.execCommand('copy')) {
                    throw new Error('Clipboard copy was rejected');
                }
                resolve();
            } catch (error) {
                reject(error);
            } finally {
                textarea.remove();
            }
        });
    };

    var decorateBlock = function (block) {
        if (block.closest('.tutorial-code-block')) return;
        var pre = block.querySelector('pre');
        if (!pre) return;

        var wrapper = document.createElement('div');
        wrapper.className = 'tutorial-code-block tutorial-code-block--collapsed';

        var toolbar = document.createElement('div');
        toolbar.className = 'tutorial-code-toolbar';
        toolbar.setAttribute('role', 'group');
        toolbar.setAttribute('aria-label', '代码操作');

        var content = document.createElement('div');
        content.className = 'tutorial-code-content';

        var status = document.createElement('span');
        status.className = 'tutorial-code-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        var foldButton = document.createElement('button');
        foldButton.type = 'button';
        foldButton.className = 'tutorial-code-action';
        setCollapsed(wrapper, foldButton, true);
        foldButton.addEventListener('click', function () {
            setCollapsed(wrapper, foldButton, !wrapper.classList.contains('tutorial-code-block--collapsed'));
        });

        var runButton = document.createElement('button');
        runButton.type = 'button';
        runButton.className = 'tutorial-code-action';
        runButton.textContent = '运行';
        runButton.setAttribute('aria-label', '运行代码');
        runButton.addEventListener('click', function () {
            window.alert('运行功能尚未开放，后续会在此处提供示例运行说明。当前不会执行代码，也不会向外发送代码。');
        });

        var copyButton = document.createElement('button');
        copyButton.type = 'button';
        copyButton.className = 'tutorial-code-action';
        copyButton.textContent = '复制代码';
        copyButton.setAttribute('aria-label', '复制代码');
        copyButton.addEventListener('click', function () {
            copyText(pre.textContent).then(function () {
                copyButton.textContent = '已复制';
                status.textContent = '代码已复制到剪贴板';
                window.setTimeout(function () {
                    copyButton.textContent = '复制代码';
                    status.textContent = '';
                }, 1600);
            }).catch(function (error) {
                console.error('Unable to copy code block', error);
                copyButton.textContent = '复制失败';
                status.textContent = '复制失败，请检查浏览器剪贴板权限';
                window.setTimeout(function () {
                    copyButton.textContent = '复制代码';
                    status.textContent = '';
                }, 2400);
            });
        });

        var code = pre.querySelector('code');
        var language = code ? (code.getAttribute('data-lang') || '') : '';
        var languageLabels = {
            go: 'Go',
            css: 'CSS',
            yaml: 'YAML',
            yml: 'YAML',
            json: 'JSON',
            shell: 'Shell',
            bash: 'Bash',
            sh: 'Shell',
            javascript: 'JavaScript',
            js: 'JavaScript',
            jsx: 'JSX',
            typescript: 'TypeScript',
            ts: 'TypeScript',
            python: 'Python',
            py: 'Python',
            text: 'Text',
            plaintext: 'Text'
        };
        var languageLabel = document.createElement('span');
        languageLabel.className = 'tutorial-code-language';
        languageLabel.textContent = languageLabels[language.toLowerCase()] ||
            (language ? language.charAt(0).toUpperCase() + language.slice(1) : 'Text');

        var formatButton = document.createElement('button');
        formatButton.type = 'button';
        formatButton.className = 'tutorial-code-action';
        formatButton.textContent = '格式化';
        formatButton.setAttribute('aria-label', '格式化代码');
        if (formatterByLanguage[language.toLowerCase()]) {
            formatButton.addEventListener('click', function () {
                formatCodeBlock(formatButton, pre, code, language, status);
            });
        } else {
            formatButton.disabled = true;
            formatButton.title = '该代码块语言暂不支持自动格式化';
            formatButton.setAttribute('aria-label', '格式化代码（该语言暂不支持）');
        }

        toolbar.appendChild(foldButton);
        toolbar.appendChild(runButton);
        if (formatButton) toolbar.appendChild(formatButton);
        toolbar.appendChild(copyButton);
        toolbar.appendChild(languageLabel);
        toolbar.appendChild(status);

        block.parentNode.insertBefore(wrapper, block);
        wrapper.appendChild(toolbar);
        wrapper.appendChild(content);
        content.appendChild(block);
    };

    var decorateRoot = function (root) {
        root.querySelectorAll(blockSelector).forEach(decorateBlock);
    };

    document.querySelectorAll(rootSelector).forEach(decorateRoot);

    var viewer = document.querySelector('.kt-article-viewer');
    if (!viewer) return;

    var observer = new MutationObserver(function (records) {
        records.forEach(function (record) {
            record.addedNodes.forEach(function (node) {
                if (node.nodeType !== Node.ELEMENT_NODE) return;
                if (node.matches(blockSelector)) {
                    if (node.closest(rootSelector)) decorateBlock(node);
                    return;
                }
                if (node.matches(rootSelector)) {
                    decorateRoot(node);
                    return;
                }
                node.querySelectorAll(rootSelector).forEach(decorateRoot);
            });
        });
    });

    observer.observe(viewer, { childList: true, subtree: true });
})();
