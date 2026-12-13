// Session-only: the list owns Files, never decoded PCM, object URLs or deck state.
export function mountTrackLibrary({ loadDeck, loadSampler }) {
    const panel = document.getElementById('trackLibrary');
    const picker = document.getElementById('libraryFiles');
    const search = document.getElementById('librarySearch');
    const list = document.getElementById('libraryList');
    const status = document.getElementById('libraryStatus');
    const clear = document.getElementById('libraryClear');
    const count = document.getElementById('libraryCount');
    const pages = document.getElementById('libraryPages');
    const range = document.getElementById('libraryRange');
    const previous = document.getElementById('libraryPrevious');
    const next = document.getElementById('libraryNext');
    const pageSize = 50; // DOM budget only; never limit imports or search.
    let offset = 0;
    let matches = [];
    picker.accept = document.getElementById('audioFile1').accept;
    const extensions = new Set(picker.accept.split(',').filter(type => type.startsWith('.')));
    const files = new Map();
    const current = new Map();
    const pending = new Map();
    const keyOf = file => JSON.stringify([file.name, file.size, file.lastModified]);
    const targets = ['Deck 1', 'Deck 2', 'Sampler'];

    function refresh() {
        for (const button of list.querySelectorAll('button[data-target]')) {
            const target = button.dataset.target;
            const key = button.closest('.library-row').dataset.key;
            button.toggleAttribute('data-current', current.get(target) === key);
            button.disabled = pending.has(target);
            button.textContent = pending.get(target) === key ? 'Loading…' : target;
        }
    }

    async function assign(target, file) {
        if (pending.has(target)) return;
        const key = keyOf(file);
        pending.set(target, key);
        refresh();
        status.textContent = `Loading ${file.name}…`;
        try {
            if (target === 'Sampler') await loadSampler(file);
            else await loadDeck(target === 'Deck 1' ? 1 : 2, file);
            current.set(target, key);
            status.textContent = `${target}: ${file.name}`;
        } catch (error) {
            panel.open = true;
            status.textContent = `Cannot load ${file.name}: ${error.message}`;
        } finally {
            pending.delete(target);
            refresh();
        }
    }

    function filter(start = 0) {
        const query = search.value.trim().toLowerCase();
        matches = [];
        for (const [key, entry] of files) {
            if (entry.searchName.includes(query)) matches.push(key);
        }
        count.textContent = files.size;
        clear.disabled = !files.size;
        renderPage(start);
    }

    function renderPage(start) {
        const total = matches.length;
        const last = Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;
        offset = Math.max(0, Math.min(start, last));
        const end = Math.min(offset + pageSize, total);
        pages.hidden = files.size === 0;
        range.textContent = total ? `${offset + 1}–${end} of ${total}` : 'No matches';
        previous.hidden = next.hidden = total <= pageSize;
        previous.disabled = offset === 0;
        next.disabled = end === total;
        list.replaceChildren();
        list.scrollTop = 0;
        for (const key of matches.slice(offset, end)) {
            const { file } = files.get(key);
            const row = document.createElement('div');
            row.className = 'library-row';
            row.dataset.key = key;
            row.setAttribute('role', 'listitem');
            const name = document.createElement('span');
            name.className = 'library-name';
            name.textContent = file.name;
            name.title = `${file.name} · ${(file.size / 1048576).toFixed(1)} MB`;
            row.append(name);
            for (const target of targets) {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.target = target;
                button.setAttribute('aria-label', `Load ${file.name} into ${target}`);
                button.onclick = () => assign(target, file);
                row.append(button);
            }
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '×';
            remove.setAttribute('aria-label', `Remove ${file.name} from library`);
            remove.onclick = () => {
                files.delete(key);
                filter(offset);
                status.textContent = `Removed ${file.name} from list only.`;
            };
            row.append(remove);
            list.append(row);
        }
        refresh();

    }

    function add(batch) {
        let skipped = 0, duplicates = 0, added = 0;
        for (const file of batch) {
            if (!file.size || (!/^(audio|video)\//.test(file.type) && !extensions.has(file.name.slice(file.name.lastIndexOf('.')).toLowerCase()))) {
                skipped++;
            } else if (files.has(keyOf(file))) duplicates++;
            else { files.set(keyOf(file), { file, searchName: file.name.toLowerCase() }); added++; }
        }
        panel.open = true;
        search.value = '';
        filter();
        status.textContent = `Added ${added} · ${duplicates} duplicates · ${skipped} unsupported or empty`;
    }

    document.getElementById('libraryAdd').onclick = () => picker.click();
    picker.onchange = () => { add(picker.files); picker.value = ''; };
    previous.onclick = () => renderPage(offset - pageSize);
    next.onclick = () => renderPage(offset + pageSize);
    search.oninput = () => { status.textContent = ''; filter(); };
    search.onkeydown = event => event.stopPropagation();
    clear.onclick = () => {
        files.clear();
        search.value = '';
        filter();
        status.textContent = 'List cleared. Loaded audio is unchanged.';
    };
    panel.ondragover = event => {
        event.preventDefault();
        if (!event.dataTransfer.types.includes('Files')) return;
        event.dataTransfer.dropEffect = 'copy';
        panel.classList.add('drag-over');
    };
    panel.ondragleave = event => {
        if (!panel.contains(event.relatedTarget)) panel.classList.remove('drag-over');
    };
    panel.ondrop = event => {
        event.preventDefault();
        event.stopPropagation();
        panel.classList.remove('drag-over');
        if (event.dataTransfer.files.length) add(event.dataTransfer.files);
    };
    return {
        load: (number, file) => assign(`Deck ${number}`, file),
        forget(target) { current.delete(target); refresh(); }
    };
}
