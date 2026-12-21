// From VRCX: the instances VRChat's own Explore page lists, row by row.

let _exiShelves = null;   // null until loaded; [{ id, title, subtitle, pageSize, items, cursor, state }]
let _exiActive = '';
let _exiFailed = false;

function openExploreInstancesModal() {
    const overlay = document.getElementById('modalExploreInstances');
    if (!overlay) return;
    overlay.style.display = 'flex';
    if (!_exiShelves) exiLoadShelves();
    exiRender();
}

function closeExploreInstancesModal() {
    const overlay = document.getElementById('modalExploreInstances');
    if (overlay) overlay.style.display = 'none';
}

function exiLoadShelves() {
    _exiFailed = false;
    sendToCS({ action: 'vrcGetExploreShelves' });
}

function _exiShelf(id = _exiActive) { return (_exiShelves || []).find(s => s.id === id) || null; }

function _exiFetch(shelf, cursor = '') {
    shelf.state = 'loading';
    sendToCS({ action: 'vrcGetExploreShelfContent', shelfId: shelf.id, count: Math.max(20, shelf.pageSize || 0), cursor });
}

function exiSelect(id) {
    _exiActive = id;
    const shelf = _exiShelf();
    if (shelf && !shelf.state) _exiFetch(shelf);
    exiRender();
}

function exiRefresh() {
    const shelf = _exiShelf();
    if (!shelf) { _exiShelves = null; exiLoadShelves(); }
    else if (shelf.state !== 'loading') { shelf.items = []; shelf.cursor = ''; _exiFetch(shelf); }
    exiRender();
}

function exiLoadMore() {
    const shelf = _exiShelf();
    if (!shelf || !shelf.cursor || shelf.state === 'loading') return;
    _exiFetch(shelf, shelf.cursor);
    exiRender();
}

function exiOnShelves(payload) {
    _exiFailed = !payload.ok;
    _exiShelves = payload.ok ? payload.shelves.map(s => ({ ...s, items: [], cursor: '', state: '' })) : null;
    if (_exiShelves?.length) exiSelect(_exiShelf() ? _exiActive : _exiShelves[0].id);
    else exiRender();
}

function exiOnContent(payload) {
    const shelf = _exiShelf(payload.shelfId);
    if (!shelf) return;
    shelf.state = payload.ok ? 'done' : 'failed';
    if (payload.ok) {
        const seen = new Set(payload.append ? shelf.items.map(i => i.location) : []);
        const fresh = (payload.items || []).filter(i => i && i.location && !seen.has(i.location) && seen.add(i.location));
        shelf.items = payload.append ? [...shelf.items, ...fresh] : fresh;
        shelf.cursor = payload.nextCursor || '';
    }
    if (shelf.id === _exiActive) exiRender();
}

function _exiCard(inst) {
    const world = inst.world || {};
    const loc = String(inst.location || '');
    const worldId = world.id || loc.split(':')[0];
    const { cls, label } = getInstanceBadge(parseFriendLocation(loc).instanceType);
    const friends = (typeof vrcFriendsData !== 'undefined' ? vrcFriendsData : []).filter(f => f.location === loc).map(f => f.displayName);
    const capacity = Number(inst.capacity || world.capacity) || 0;
    const users = Number(inst.userCount) || 0;
    const meta = [
        label ? `<span class="vrcn-badge ${cls}">${esc(label)}</span>` : '',
        `<span class="msi" style="font-size:12px;">person</span> ${capacity ? `${users}/${capacity}` : users}`,
        inst.dominantLanguage ? esc(String(inst.dominantLanguage).toUpperCase()) : '',
        friends.length ? `<span class="msi" style="font-size:12px;">group</span> ${friends.length}` : '',
    ].filter(Boolean).join(' · ');
    const image = world.thumbnailImageUrl || world.imageUrl || 'fallback_cover.png';
    const owner = inst.displayName || inst.ownerName || '';
    return `<div class="vrcn-content-card" data-exi="${esc(loc)}" onclick="openWorldSearchDetail('${esc(jsq(worldId))}')" title="${esc(friends.join(', '))}">
        <div class="cc-bg"><img src="${esc(image)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='fallback_cover.png'" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></div>
        <div class="cc-scrim"></div>
        <div class="cc-content">
            <div class="cc-name">${esc(world.name || worldId)}</div>
            ${owner ? `<div class="cc-meta">${esc(owner)}</div>` : ''}
            <div class="cc-bottom-row"><div class="cc-meta">${meta}</div>
                <button class="vrcn-button" onclick="event.stopPropagation();worldJoinAction('${esc(jsq(loc))}')"><span class="msi" style="font-size:14px;">login</span> ${esc(t('common.join', 'Join'))}</button></div>
        </div>
    </div>`;
}

function exiRender() {
    const grid = document.getElementById('exiGrid');
    if (!grid) return;
    const shelf = _exiShelf();
    document.getElementById('exiTabs').innerHTML = (_exiShelves || []).map(s =>
        `<button class="fd-tab${s.id === _exiActive ? ' active' : ''}" onclick="exiSelect('${esc(jsq(s.id))}')">${esc(s.title || s.id)}</button>`).join('');
    document.getElementById('exiSubtitle').textContent = shelf?.subtitle || '';
    document.getElementById('exiMore').style.display = shelf?.cursor && shelf.state !== 'loading' ? 'flex' : 'none';
    if (_exiFailed || shelf?.state === 'failed') grid.innerHTML = emptyStateHtml('cloud_off', esc(t('explore_instances.failed', 'Could not load instances')));
    else if (!_exiShelves || (shelf?.state === 'loading' && !shelf.items.length)) grid.innerHTML = loadingStateHtml();
    else if (!shelf?.items.length) grid.innerHTML = emptyStateHtml('public', esc(t('explore_instances.empty', 'No instances right now')));
    else grid.innerHTML = shelf.items.map(_exiCard).join('');
}
