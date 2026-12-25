// Eagle opens this page anew for every selected picture, with its path, language and theme in the address.
(async () => {
    'use strict';
    const asked = new URLSearchParams(location.search), panel = document.getElementById('panel');
    const language = (asked.get('lang') || 'en').replace('_', '-');
    const languages = Object.keys(PHOTO_STRINGS), words = PHOTO_STRINGS[languages.find(l => l === language) || languages.find(l => l.split('-')[0] === language.split('-')[0]) || 'en'];
    const t = (key, fallback) => words[key] || PHOTO_STRINGS.en[key] || fallback;
    const make = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text) e.textContent = text; return e; };

    const selectedPath = async () => { // In case Eagle leaves the path out of the address one day.
        const [item] = await window.eagle.item.getSelected();
        return item?.filePath || '';
    };
    const where = details => {
        const people = (Array.isArray(details?.players) ? details.players : []).map(p => p?.displayName).filter(n => typeof n === 'string' && n);
        const rows = [[t('world'), details?.world?.name], [t('people'), people.join(', ')]].filter(r => typeof r[1] === 'string' && r[1]);
        if (!rows.length) return null;
        const box = make('div', 'photo-where');
        for (const [label, value] of rows) { const row = make('div', 'ps-row'); row.append(make('span', 'ps-label', label), make('span', 'ps-value', value)); box.append(row); }
        return box;
    };

    try {
        const { settings, details } = readPhoto(asked.get('path') || await selectedPath());
        const place = where(details);
        if (place) panel.append(place);
        if (settings) {
            if (settings.avatar?.name) panel.append(make('h1', 'photo-avatar', String(settings.avatar.name)));
            const card = make('div');
            card.innerHTML = PhotoSettings.render(settings, { t }); // It escapes everything that comes from the photo.
            panel.append(card);
        } else panel.append(make('p', 'ps-note', t('no_settings')));
    } catch (error) {
        console.error(error);
        panel.replaceChildren(make('p', 'ps-note', t('unreadable')));
    }
})();
