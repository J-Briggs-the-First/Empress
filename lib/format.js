// SPDX-License-Identifier: GPL-3.0-or-later
// Turns an ordered layout (list of entries) into display text. Pure JS.

import {FIELD_MAP} from './metadata/fields.js';

/**
 * A layout entry. Stored in GSettings either as a bare field id ("artist")
 * or as a JSON object string for entries with options.
 *
 * @typedef {object} Entry
 * @property {string} id         Field id, or "text" for literal text.
 * @property {string} [text]     Literal text (id === "text").
 * @property {string} [prefix]
 * @property {string} [suffix]
 * @property {boolean} [attach]  Join to the previous item without the separator.
 */

/** @returns {Entry} */
export function parseEntry(s) {
    if (typeof s !== 'string')
        return {id: ''};
    const trimmed = s.trim();
    if (trimmed.startsWith('{')) {
        try {
            const obj = JSON.parse(trimmed);
            if (obj && typeof obj.id === 'string')
                return obj;
        } catch {
            // fall through
        }
        return {id: ''};
    }
    return {id: trimmed};
}

/** @param {Entry} entry */
export function serializeEntry(entry) {
    const extra = Object.keys(entry).filter(k => k !== 'id' && entry[k] !== undefined && entry[k] !== '' && entry[k] !== false);
    if (extra.length === 0)
        return entry.id;
    const out = {id: entry.id};
    for (const k of extra)
        out[k] = entry[k];
    return JSON.stringify(out);
}

/** True when any entry in the list uses a time-dependent field. */
export function usesTimedFields(entries) {
    return entries.map(e => (typeof e === 'string' ? parseEntry(e) : e))
        .some(e => FIELD_MAP.get(e.id)?.timed);
}

/**
 * Resolve entries into groups. A group is a run of entries joined by `attach`.
 * Empty fields are skipped, along with their prefix and suffix, so separators never dangle.
 *
 * @param {Array<string|Entry>} entries
 * @param {object} track
 * @param {object} [state]
 * @returns {string[]} groups
 */
export function resolveGroups(entries, track, state = {}) {
    const groups = [];
    let current = null;
    let hasField = false;

    for (const raw of entries) {
        const entry = typeof raw === 'string' ? parseEntry(raw) : raw;
        let value;
        if (entry.id === 'text') {
            value = entry.text ?? '';
        } else {
            const field = FIELD_MAP.get(entry.id);
            if (!field)
                continue;
            value = field.get(track, state) ?? '';
            if (value)
                hasField = true;
        }
        if (!value)
            continue;

        const piece = `${entry.prefix ?? ''}${value}${entry.suffix ?? ''}`;
        if (entry.attach && current !== null)
            current.text += piece;
        else
            groups.push(current = {text: piece});
    }

    // Literal text alone is not meaningful.
    if (!hasField)
        return [];
    return groups.map(g => g.text);
}

/**
 * Format entries as a single line.
 *
 * @param {Array<string|Entry>} entries
 * @param {object} track
 * @param {object} state
 * @param {string} separator
 */
export function formatLine(entries, track, state, separator) {
    return resolveGroups(entries, track, state).join(separator);
}

/**
 * Format entries as two lines: the first group, then the rest.
 *
 * @returns {[string, string]}
 */
export function formatTwoLines(entries, track, state, separator) {
    const groups = resolveGroups(entries, track, state);
    return [groups[0] ?? '', groups.slice(1).join(separator)];
}

/** Truncate to `max` characters (by code point), adding an ellipsis. */
export function truncate(text, max) {
    const chars = Array.from(text);
    if (chars.length <= max)
        return text;
    return `${chars.slice(0, Math.max(1, max - 1)).join('').trimEnd()}…`;
}
