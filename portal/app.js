(() => {
  let DATA = null;
  let IS_LOCAL_SERVER = false;
  let currentDocId = 'readme';
  let currentFilter = 'all';

  const PATH_TO_DOC = {
    'readme.md': 'readme',
    'architecture.md': 'architecture',
    'roadmap.md': 'roadmap',
    'progress.md': 'progress',
    'tasks.md': 'tasks',
    'workflow_cookbook.md': 'cookbook',
    'cli_and_manifest.md': 'cli',
    'testing.md': 'testing',
    'specialist_tools.md': 'specialists',
    'operations.md': 'operations',
  };

  const CHEATSHEET = [
    {
      title: '1. Luồng Shop may mặc — xuất 2 biến thể chữ (SHOP-01)',
      cmd: "$node = '.runtime/tools/node/node-v26.11.1-win-x64/node.exe'\n& $node src/cli.mjs shop --action templates\n& $node src/cli.mjs shop --action variants --garment-template polo-vertical-9x16 --clip fixtures/shop/garment-showcase.mp4 --variants fixtures/shop/variants.json --out outputs/repro/shop-campaign --id shop-polo-9x16",
    },
    {
      title: '2. Chạy trọn bộ 8 tệp kiểm thử tự động (21/21 bài)',
      cmd: "& $node --test tests/polo.test.mjs tests/clip.test.mjs tests/narration.test.mjs tests/batch.test.mjs tests/p1-p3.test.mjs tests/p2-upgrades.test.mjs tests/runtime-adapters.test.mjs tests/shop-workflow.test.mjs",
    },
    {
      title: '3. Quảng cáo Polo A/B & QC pixel lossless',
      cmd: "& $node src/cli.mjs build --manifest fixtures/polo/project.json --out outputs/repro/variant-a\n& $node src/cli.mjs build --manifest fixtures/polo/project.json --copy fixtures/polo/variant-b.json --out outputs/repro/variant-b\n& $node src/cli.mjs render --out outputs/repro/variant-a\n& $node src/cli.mjs render --out outputs/repro/variant-b\n& $node src/cli.mjs qc --first outputs/repro/variant-a --second outputs/repro/variant-b --out outputs/repro/qc",
    },
    {
      title: '4. Cập nhật Web Portal & gói NotebookLM',
      cmd: "& $node scripts/export-ai-bundle.mjs\n& $node scripts/build-portal.mjs\n& $node scripts/serve-portal.mjs 4173",
    },
  ];

  const escapeHtml = s => String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

  const slugify = text => text
    .replace(/<[^>]+>/g, '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');

  function copyText(text, btn) {
    navigator.clipboard?.writeText(text).then(() => {
      if (!btn) return;
      const old = btn.textContent;
      btn.textContent = 'Đã chép';
      setTimeout(() => { btn.textContent = old; }, 1400);
    }).catch(() => {});
  }

  function fallbackMarkdown(md) {
    const blocks = md.split(/```(\w*)\n([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < blocks.length; i++) {
      if (i % 3 === 1) continue;
      if (i % 3 === 2) {
        const lang = blocks[i - 1] || '';
        html += `<pre><code class="language-${escapeHtml(lang)}">${escapeHtml(blocks[i].trimEnd())}</code></pre>`;
        continue;
      }
      const lines = blocks[i].split('\n');
      for (const line of lines) {
        if (/^###\s+/.test(line)) html += `<h3>${escapeHtml(line.replace(/^###\s+/, ''))}</h3>`;
        else if (/^##\s+/.test(line)) html += `<h2>${escapeHtml(line.replace(/^##\s+/, ''))}</h2>`;
        else if (/^#\s+/.test(line)) html += `<h1>${escapeHtml(line.replace(/^#\s+/, ''))}</h1>`;
        else if (/^---+$/.test(line.trim())) html += '<hr>';
        else if (line.trim()) {
          const inline = escapeHtml(line)
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
          html += `<p>${inline}</p>`;
        }
      }
    }
    return html;
  }

  function initMermaid() {
    if (!window.mermaid) return;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    window.mermaid.initialize({
      startOnLoad: false,
      theme: isDark ? 'dark' : 'default',
      securityLevel: 'loose',
    });
  }

  function setView(viewName, updateHash = true) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${viewName}`));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.nav === viewName));
    if (updateHash && viewName !== 'docs') {
      history.replaceState(null, '', `#${viewName}`);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderOverview() {
    const s = DATA.summary;
    const statusList = document.getElementById('hero-status-list');
    statusList.innerHTML = `
      <li><span class="dot dot-ok"></span><span><strong>Checklist gốc:</strong> <code>${s.checklistDone}/${s.checklistTotal}</code> công việc Đã xong (gồm cả <code>P3-03</code> MCP for Blender 6/6 live).</span></li>
      <li><span class="dot dot-warn"></span><span><strong>Tạm hoãn chờ xác minh sống:</strong> <code>${s.deferredIds.join(', ')}</code> (chờ tệp MP4 AI thật &amp; phiên Flow UI của người dùng).</span></li>
      <li><span class="dot dot-ok"></span><span><strong>Lộ trình mở rộng (tách biệt):</strong> <code>${s.extensionDone}/${s.extensionTotal}</code> (<code>${s.extensionIds.join(', ')}</code> — luồng shop may mặc).</span></li>
      <li><span class="dot dot-ok"></span><span><strong>Kiểm thử tự động:</strong> <code>${s.testsPassed}/${s.testsTotal}</code> bài đạt trên ${s.testFiles} tệp <code>node:test</code>.</span></li>
    `;

    const kpis = [
      { label: 'Checklist gốc', value: `${s.checklistDone}/${s.checklistTotal}`, sub: `Còn ${s.deferredIds.length} mục chờ live test` },
      { label: 'Lộ trình mở rộng', value: `${s.extensionDone}/${s.extensionTotal}`, sub: 'SHOP-01 đạt cả CLI & Studio' },
      { label: 'Bản xuất & Studio', value: `${s.metrics.renderedDeliverables}`, sub: `${s.metrics.studioRoundtripPass} vòng tròn OpenMotion Studio` },
      { label: 'CLI & Khuôn mẫu', value: `${s.cliCommands} / ${s.templatesCount}`, sub: `${s.cliCommands} lệnh CLI · ${s.templatesCount} template v1` },
    ];
    document.getElementById('kpi-grid').innerHTML = kpis.map(k => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-value">${escapeHtml(k.value)}</div>
        <div class="kpi-sub">${escapeHtml(k.sub)}</div>
      </div>
    `).join('');

    const grid = document.getElementById('cheatsheet-grid');
    grid.innerHTML = '';
    for (const item of CHEATSHEET) {
      const card = document.createElement('div');
      card.className = 'cheat-card';
      card.innerHTML = `
        <div class="cheat-head">
          <strong>${escapeHtml(item.title)}</strong>
          <button class="copy-btn">Sao chép</button>
        </div>
        <pre class="code-snippet"><code>${escapeHtml(item.cmd)}</code></pre>
      `;
      card.querySelector('.copy-btn').addEventListener('click', e => copyText(item.cmd, e.currentTarget));
      grid.appendChild(card);
    }
  }

  function renderSidebar() {
    const groups = new Map();
    for (const doc of DATA.docs) {
      if (!groups.has(doc.group)) groups.set(doc.group, []);
      groups.get(doc.group).push(doc);
    }
    const sidebar = document.getElementById('docs-sidebar');
    sidebar.innerHTML = '';
    for (const [groupName, items] of groups) {
      const div = document.createElement('div');
      div.className = 'sidebar-group';
      div.innerHTML = `<h4>${escapeHtml(groupName)}</h4>`;
      for (const doc of items) {
        const btn = document.createElement('button');
        btn.className = `doc-link${doc.id === currentDocId ? ' active' : ''}`;
        btn.textContent = doc.title;
        btn.dataset.docId = doc.id;
        btn.addEventListener('click', () => openDoc(doc.id));
        div.appendChild(btn);
      }
      sidebar.appendChild(div);
    }
  }

  async function openDoc(docId, anchor = null, updateHash = true) {
    const idx = DATA.docs.findIndex(d => d.id === docId);
    const doc = DATA.docs[idx >= 0 ? idx : 0];
    currentDocId = doc.id;
    setView('docs', false);
    if (updateHash) {
      history.replaceState(null, '', anchor ? `#doc/${doc.id}/${anchor}` : `#doc/${doc.id}`);
    }
    document.querySelectorAll('.doc-link').forEach(b => b.classList.toggle('active', b.dataset.docId === doc.id));

    document.getElementById('doc-meta').innerHTML = `
      <span>Tệp nguồn: <code>${escapeHtml(doc.path)}</code></span>
      <span>Nhóm: <strong>${escapeHtml(doc.group)}</strong></span>
    `;

    const body = document.getElementById('doc-body');
    if (window.marked) {
      window.marked.setOptions({ gfm: true, breaks: false });
      body.innerHTML = window.marked.parse(doc.content);
    } else {
      body.innerHTML = fallbackMarkdown(doc.content);
    }

    // Chuyển đổi GitHub Alerts ([!NOTE], [!TIP], [!IMPORTANT], [!WARNING])
    body.querySelectorAll('blockquote').forEach(bq => {
      const firstP = bq.querySelector('p');
      if (!firstP) return;
      const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(firstP.innerHTML);
      if (m) {
        const kind = m[1].toLowerCase();
        bq.classList.add(`alert-${kind}`);
        firstP.innerHTML = `<strong>${m[1]}:</strong> ` + firstP.innerHTML.slice(m[0].length);
      }
    });

    // Gán ID cho tiêu đề để nhảy mục lục
    const tocList = document.getElementById('toc-list');
    tocList.innerHTML = '';
    body.querySelectorAll('h2, h3').forEach(h => {
      const id = slugify(h.textContent);
      h.id = id;
      const li = document.createElement('li');
      li.className = h.tagName === 'H3' ? 'lvl-3' : 'lvl-2';
      const a = document.createElement('a');
      a.href = `#doc/${doc.id}/${id}`;
      a.textContent = h.textContent;
      a.addEventListener('click', e => {
        e.preventDefault();
        h.scrollIntoView({ behavior: 'smooth' });
      });
      li.appendChild(a);
      tocList.appendChild(li);
    });

    // Xử lý khối Mermaid & thêm nút sao chép cho code block
    const mermaidNodes = [];
    body.querySelectorAll('pre').forEach(pre => {
      const code = pre.querySelector('code');
      if (!code) return;
      if (code.classList.contains('language-mermaid')) {
        const wrap = document.createElement('div');
        wrap.className = 'mermaid-wrap';
        const div = document.createElement('div');
        div.className = 'mermaid';
        div.textContent = code.textContent;
        wrap.appendChild(div);
        pre.replaceWith(wrap);
        mermaidNodes.push(div);
        return;
      }
      const btn = document.createElement('button');
      btn.className = 'pre-copy';
      btn.textContent = 'Chép';
      btn.addEventListener('click', () => copyText(code.textContent, btn));
      pre.appendChild(btn);
    });

    if (mermaidNodes.length && window.mermaid) {
      initMermaid();
      try {
        await window.mermaid.run({ nodes: mermaidNodes });
      } catch {}
    }

    // Điều hướng mượt các link nội bộ .md và ảnh outputs/ khi chạy local
    body.querySelectorAll('a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (!href || /^https?:\/\//i.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return;
      }
      if (href.startsWith('#')) {
        a.addEventListener('click', e => {
          e.preventDefault();
          const target = document.getElementById(decodeURIComponent(href.slice(1)));
          target?.scrollIntoView({ behavior: 'smooth' });
        });
        return;
      }
      const [filePart, hashPart] = href.split('#');
      const base = filePart.split('/').pop().toLowerCase();
      if (PATH_TO_DOC[base] && !filePart.includes('../../')) {
        a.href = `#doc/${PATH_TO_DOC[base]}${hashPart ? '/' + hashPart : ''}`;
        a.addEventListener('click', e => {
          e.preventDefault();
          openDoc(PATH_TO_DOC[base], hashPart || null);
        });
      } else if (IS_LOCAL_SERVER && (filePart.startsWith('../outputs/') || filePart.startsWith('outputs/'))) {
        const clean = filePart.replace(/^\.\.\//, '');
        a.href = `/${clean}`;
        a.target = '_blank';
      } else {
        a.title = `Đường dẫn tương đối trong workspace: ${href}`;
      }
    });

    // Nút Trước / Sau
    const pager = document.getElementById('doc-pager');
    pager.innerHTML = '';
    const prev = DATA.docs[idx - 1];
    const next = DATA.docs[idx + 1];
    if (prev) {
      const b = document.createElement('button');
      b.className = 'pager-btn';
      b.textContent = `← ${prev.title}`;
      b.addEventListener('click', () => openDoc(prev.id));
      pager.appendChild(b);
    } else {
      pager.appendChild(document.createElement('span'));
    }
    if (next) {
      const b = document.createElement('button');
      b.className = 'pager-btn';
      b.textContent = `${next.title} →`;
      b.addEventListener('click', () => openDoc(next.id));
      pager.appendChild(b);
    }

    if (anchor) {
      setTimeout(() => {
        document.getElementById(decodeURIComponent(anchor))?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
    }
  }

  function renderGallery() {
    const grid = document.getElementById('gallery-grid');
    const items = currentFilter === 'all'
      ? DATA.showcase
      : DATA.showcase.filter(i => i.template === currentFilter);
    grid.innerHTML = '';
    for (const item of items) {
      const videoUrl = item.bundledVideo || (IS_LOCAL_SERVER ? item.localVideo : null);
      const card = document.createElement('article');
      card.className = 'gallery-card';
      card.innerHTML = `
        <div class="gallery-thumb">
          ${item.poster ? `<img src="./${escapeHtml(item.poster)}" alt="${escapeHtml(item.title)}" loading="lazy">` : ''}
          <span class="gallery-badge">${escapeHtml(item.badge)}</span>
        </div>
        <div class="gallery-body">
          <h3>${escapeHtml(item.title)}</h3>
          <div class="gallery-specs">${escapeHtml(item.specs)}</div>
          <p>${escapeHtml(item.description)}</p>
          <div class="gallery-actions">
            ${videoUrl ? '<button class="btn btn-primary btn-play">▶ Phát MP4</button>' : '<button class="btn btn-secondary btn-play">🔍 Xem ảnh QC lớn</button>'}
            <button class="btn btn-secondary btn-doc">Xem bằng chứng</button>
          </div>
        </div>
      `;
      const openMedia = () => openModal(item, videoUrl);
      card.querySelector('.gallery-thumb').addEventListener('click', openMedia);
      card.querySelector('.btn-play').addEventListener('click', openMedia);
      card.querySelector('.btn-doc').addEventListener('click', () => openDoc(item.docId));
      grid.appendChild(card);
    }
  }

  function openModal(item, videoUrl) {
    document.getElementById('modal-title').textContent = item.title;
    document.getElementById('modal-specs').textContent = item.specs;
    const body = document.getElementById('modal-body');
    if (videoUrl) {
      body.innerHTML = `<video controls autoplay playsinline src="${escapeHtml(videoUrl)}" ${item.poster ? `poster="./${escapeHtml(item.poster)}"` : ''}></video>`;
    } else if (item.poster) {
      body.innerHTML = `
        <img src="./${escapeHtml(item.poster)}" alt="${escapeHtml(item.title)}">
        <p class="modal-note">Bản web tĩnh này không đính kèm MP4 nặng để giữ repo gọn. Chạy <code>scripts/serve-portal.mjs</code> trên máy cục bộ hoặc build bằng <code>scripts/build-portal.mjs --with-videos</code> để phát video MP4 trực tiếp.</p>
      `;
    }
    document.getElementById('media-modal').classList.remove('hidden');
  }

  function closeModal() {
    const modal = document.getElementById('media-modal');
    modal.classList.add('hidden');
    document.getElementById('modal-body').innerHTML = '';
  }

  function renderShare() {
    const container = document.getElementById('ai-bundle-links');
    container.innerHTML = DATA.aiBundles.map(b => `
      <div class="bundle-item">
        <code>exports/ai-bundle/${escapeHtml(b.name)}</code>
        ${IS_LOCAL_SERVER && b.availableLocally
          ? `<a class="btn btn-secondary" href="${escapeHtml(b.localUrl)}" download>⬇ Tải tệp</a>`
          : `<span class="muted">Sinh bằng <code>node scripts/export-ai-bundle.mjs</code></span>`}
      </div>
    `).join('');
  }

  function setupSearch() {
    const input = document.getElementById('global-search');
    const dropdown = document.getElementById('search-results');
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) {
        dropdown.classList.add('hidden');
        return;
      }
      const hits = [];
      for (const doc of DATA.docs) {
        const lower = doc.content.toLowerCase();
        const pos = lower.indexOf(q);
        if (pos === -1) continue;
        const start = Math.max(0, pos - 45);
        const end = Math.min(doc.content.length, pos + q.length + 75);
        const snippet = doc.content.slice(start, end).replace(/\s+/g, ' ');
        hits.push({ doc, snippet });
      }
      if (!hits.length) {
        dropdown.innerHTML = '<div class="search-item"><span>Không tìm thấy kết quả phù hợp.</span></div>';
      } else {
        dropdown.innerHTML = hits.slice(0, 8).map(h => {
          const safe = escapeHtml(h.snippet).replace(
            new RegExp(escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
            m => `<mark>${m}</mark>`,
          );
          return `<button class="search-item" data-doc="${escapeHtml(h.doc.id)}"><strong>${escapeHtml(h.doc.title)}</strong><span>...${safe}...</span></button>`;
        }).join('');
        dropdown.querySelectorAll('.search-item[data-doc]').forEach(btn => {
          btn.addEventListener('click', () => {
            dropdown.classList.add('hidden');
            input.value = '';
            openDoc(btn.dataset.doc);
          });
        });
      }
      dropdown.classList.remove('hidden');
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('.search-box')) dropdown.classList.add('hidden');
    });
  }

  function applyRouteFromHash() {
    const hash = location.hash.replace(/^#/, '');
    if (!hash || hash === 'overview') return setView('overview', false);
    if (hash === 'gallery') return setView('gallery', false);
    if (hash === 'share') return setView('share', false);
    if (hash === 'docs') return openDoc(currentDocId, null, false);
    if (hash.startsWith('doc/')) {
      const [, docId, anchor] = hash.split('/');
      return openDoc(docId || 'readme', anchor || null, false);
    }
    setView('overview', false);
  }

  async function boot() {
    const savedTheme = localStorage.getItem('acs-theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }

    try {
      const health = await fetch('/api/portal-health', { cache: 'no-store' });
      IS_LOCAL_SERVER = health.ok;
    } catch {
      IS_LOCAL_SERVER = false;
    }

    const res = await fetch('./data/portal-data.json', { cache: 'no-store' });
    DATA = await res.json();

    document.getElementById('footer-generated').textContent =
      `Cập nhật dữ liệu: ${new Date(DATA.generatedAt).toLocaleString('vi-VN')}${IS_LOCAL_SERVER ? ' · Chế độ cục bộ (phát MP4 Range)' : ' · Chế độ web tĩnh'}`;

    renderOverview();
    renderSidebar();
    renderGallery();
    renderShare();
    setupSearch();

    document.querySelectorAll('[data-nav]').forEach(el => {
      el.addEventListener('click', e => {
        e.preventDefault();
        const target = el.dataset.nav;
        if (target === 'docs') openDoc(currentDocId);
        else setView(target);
      });
    });
    document.querySelectorAll('[data-open-doc]').forEach(el => {
      el.addEventListener('click', () => openDoc(el.dataset.openDoc));
    });
    document.querySelectorAll('#gallery-filters .filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        document.querySelectorAll('#gallery-filters .filter-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderGallery();
      });
    });
    document.querySelectorAll('[data-close-modal]').forEach(el => el.addEventListener('click', closeModal));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

    document.getElementById('theme-toggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('acs-theme', next);
      if (document.getElementById('view-docs').classList.contains('active')) {
        openDoc(currentDocId, null, false);
      }
    });

    window.addEventListener('hashchange', applyRouteFromHash);
    applyRouteFromHash();
  }

  window.addEventListener('DOMContentLoaded', boot);
})();
