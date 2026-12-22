(function () {
  var root = document.documentElement;
  var base = root.getAttribute("data-base") || "/";
  var locale = root.getAttribute("data-locale") || "pt-BR";
  var searchUrl = base + "assets/search-" + locale + ".json";
  var index = null;
  var pending = null;

  function normalize(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (pending) return pending;
    pending = fetch(searchUrl)
      .then(function (response) { return response.ok ? response.json() : []; })
      .then(function (data) { index = Array.isArray(data) ? data : []; return index; })
      .catch(function () { index = []; return index; });
    return pending;
  }

  function scoreItem(item, terms) {
    var title = normalize(item.title);
    var description = normalize(item.description);
    var text = normalize(item.text);
    var score = 0;
    for (var i = 0; i < terms.length; i += 1) {
      var term = terms[i];
      if (!term) continue;
      if (title.indexOf(term) >= 0) score += 8;
      if (description.indexOf(term) >= 0) score += 4;
      if (text.indexOf(term) >= 0) score += 1;
    }
    return score;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function setupSearch(input) {
    var panel = document.getElementById("site-search-results");
    if (!input || !panel) return;
    var timer = null;

    function close() {
      panel.classList.remove("open");
      panel.innerHTML = "";
    }

    function render(query) {
      var terms = normalize(query).split(/\s+/).filter(Boolean);
      if (terms.length === 0) {
        close();
        return;
      }
      loadIndex().then(function (items) {
        var results = items
          .map(function (item) { return { item: item, score: scoreItem(item, terms) }; })
          .filter(function (entry) { return entry.score > 0; })
          .sort(function (a, b) { return b.score - a.score; })
          .slice(0, 6);
        panel.innerHTML = "";
        if (results.length === 0) {
          var empty = document.createElement("div");
          empty.className = "search-empty";
          empty.textContent = locale === "en" ? "No articles found." : "Nenhum artigo encontrado.";
          panel.appendChild(empty);
        } else {
          results.forEach(function (result) {
            var link = document.createElement("a");
            link.className = "search-result";
            link.href = result.item.url;
            link.innerHTML = "<strong>" + escapeHtml(result.item.title) + "</strong><span>" + escapeHtml(result.item.description) + "</span>";
            panel.appendChild(link);
          });
        }
        panel.classList.add("open");
      });
    }

    input.addEventListener("input", function () {
      window.clearTimeout(timer);
      var value = input.value;
      timer = window.setTimeout(function () { render(value); }, 120);
    });

    input.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        input.value = "";
        close();
      }
      if (event.key === "Enter") {
        var first = panel.querySelector("a");
        if (first) {
          event.preventDefault();
          window.location.href = first.href;
        }
      }
    });

    document.addEventListener("click", function (event) {
      if (event.target === input || panel.contains(event.target)) return;
      close();
    });

    input.addEventListener("focus", function () {
      if (input.value.trim()) render(input.value);
    });
  }

  function setupPlatformDownload() {
    var button = document.querySelector("[data-download-primary]");
    if (!button) return;
    var platform = String(
      (navigator.userAgentData && navigator.userAgentData.platform) ||
        navigator.platform ||
        navigator.userAgent ||
        "",
    );
    if (!/win/i.test(platform)) return;
    var label = button.getAttribute("data-windows-label");
    if (label) button.textContent = label;
    var note = document.querySelector("[data-download-note]");
    var noteText = note && note.getAttribute("data-windows-text");
    if (note && noteText) note.textContent = noteText;
  }

  setupPlatformDownload();
  document.querySelectorAll("[data-site-search]").forEach(setupSearch);
})();
