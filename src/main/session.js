'use strict';
// Holds the scan results. The interface only refers to categories and item numbers,
// so it can never ask for a path that was not listed.

class Session {
  constructor(categories) {
    this.categories = categories;
    this.results = new Map();
  }

  set(id, result) {
    this.results.set(id, result);
  }

  summary(category) {
    const r = this.results.get(category.id);
    const { id, label, description, kind, warning } = category;
    const base = { id, label, description, kind, warning, admin: !!category.admin, unsized: !!category.unsized };
    if (!r) return { ...base, scanned: false };
    return {
      ...base,
      scanned: true,
      count: r.items.length,
      size: r.items.reduce((n, i) => n + i.size, 0),
      links: r.links || 0,
      errors: r.errors || 0,
      redirected: r.redirected || [],
      note: r.note || '',
    };
  }

  summaries() {
    return this.categories.map((c) => this.summary(c));
  }

  page(id, offset, limit, query = '') {
    const items = this.results.get(id)?.items || [];
    const q = query.toLowerCase();
    const rows = [];
    let matches = 0;
    for (let i = 0; i < items.length; i++) {
      if (q && !items[i].path.toLowerCase().includes(q)) continue;
      if (matches >= offset && rows.length < limit) rows.push({ n: i, ...items[i] });
      matches++;
    }
    return { rows, matches };
  }

  /** @param {{id:string, excluded?:number[]}[]} selection */
  plan(selection) {
    const plan = [];
    for (const { id, excluded = [] } of selection) {
      const category = this.categories.find((c) => c.id === id);
      const result = this.results.get(id);
      if (!category || !result) continue;
      let items = result.items;
      if (category.kind === 'files') {
        const skip = new Set(excluded);
        items = items.filter((_, i) => !skip.has(i));
        if (!items.length) continue;
      } else if (!items.length && !category.unsized) {
        continue;
      }
      plan.push({ category, items, size: items.reduce((n, i) => n + i.size, 0) });
    }
    return plan;
  }
}

module.exports = { Session };
