/* ============================================
   AGOGE - Graphiques SVG
   Redessinés à la largeur réelle : le texte garde sa taille sur tous les écrans.
   ============================================ */
const Charts = (() => {
  const { html, num, formatDate } = UI;

  function mount(el, draw) {
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (!el.isConnected) return observer.disconnect();
      const next = Math.floor(el.clientWidth);
      if (!next || next === width) return;
      width = next;
      UI.setHtml(el, draw(width));
    });
    observer.observe(el);
  }

  // Graduations rondes (1, 2, 5, 10...) qui encadrent les valeurs
  function ticks(min, max, count = 4) {
    const span = max - min || 1;
    const power = 10 ** Math.floor(Math.log10(span / count));
    const step = [1, 2, 5, 10].map((m) => m * power).find((s) => span / s <= count) || 10 * power;
    const values = [];
    for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) values.push(Number(v.toFixed(6)));
    return values;
  }

  // entries : [{ date, value }] triées par date
  function line(el, entries, { label, unit }) {
    // Plusieurs valeurs le même jour : la dernière compte
    const points = [...new Map(entries.map((e) => [e.date, e.value])).entries()]
      .map(([date, value]) => ({ date, value: Number(value), time: Date.parse(date) }));
    if (points.length < 2) return;
    mount(el, (width) => {
      const height = 220;
      const pad = { top: 14, right: 46, bottom: 28, left: 42 };
      const values = points.map((p) => p.value);
      const scale = ticks(Math.min(...values) - 0.3, Math.max(...values) + 0.3);
      const [low, high] = [scale[0], scale[scale.length - 1]];
      const [start, end] = [points[0].time, points[points.length - 1].time];
      const x = (t) => pad.left + ((t - start) / (end - start)) * (width - pad.left - pad.right);
      const y = (v) => pad.top + ((high - v) / (high - low)) * (height - pad.top - pad.bottom);
      const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.time).toFixed(1)} ${y(p.value).toFixed(1)}`).join('');
      const last = points[points.length - 1];
      return html`
        <svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"
          aria-label="${label}, de ${num(points[0].value, 1)} à ${num(last.value, 1)} ${unit}">
          ${scale.map((v) => html`
            <line class="chart-grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(v)}" y2="${y(v)}"></line>
            <text class="chart-label" x="${pad.left - 8}" y="${y(v) + 4}" text-anchor="end">${num(v, 1)}</text>`)}
          <path class="chart-line" d="${path}"></path>
          ${points.map((p) => html`
            <g class="chart-point"><title>${formatDate(p.date)} : ${num(p.value, 1)} ${unit}</title>
              <circle class="chart-hit" cx="${x(p.time)}" cy="${y(p.value)}" r="12"></circle>
              <circle class="chart-dot" cx="${x(p.time)}" cy="${y(p.value)}" r="${p === last ? 5 : 3}"></circle></g>`)}
          <text class="chart-value" x="${x(last.time) + 10}" y="${y(last.value) + 5}">${num(last.value, 1)}</text>
          <text class="chart-label" x="${pad.left}" y="${height - 6}">${formatDate(points[0].date)}</text>
          <text class="chart-label" x="${width - pad.right}" y="${height - 6}" text-anchor="end">${formatDate(last.date)}</text>
        </svg>`;
    });
  }

  // days : [{ date, calories, goal? }] ; goal : objectif de calories ou 0. Un jour peut avoir le sien (repos fixé par le coach).
  function calories(el, days, goal) {
    mount(el, (width) => {
      const height = 170;
      const pad = { top: 22, bottom: 24 };
      const max = Math.max(goal || 0, ...days.flatMap((d) => [d.calories, d.goal || 0]), 1);
      const slot = width / days.length;
      const bar = Math.min(44, slot - 8);
      const y = (v) => pad.top + (1 - v / max) * (height - pad.top - pad.bottom);
      return html`
        <svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Calories des 7 derniers jours">
          ${days.map((d, i) => {
            const left = slot * i + (slot - bar) / 2;
            const isToday = i === days.length - 1;
            return html`
              <g><title>${formatDate(d.date)} : ${num(d.calories)} kcal</title>
                <rect class="chart-bar ${isToday ? 'is-current' : ''}" x="${left}" width="${bar}" y="${y(d.calories)}" height="${Math.max(d.calories ? 2 : 0, y(0) - y(d.calories))}"></rect>
                ${d.calories ? html`<text class="chart-bar-value" x="${left + bar / 2}" y="${y(d.calories) - 6}" text-anchor="middle">${num(d.calories)}</text>` : ''}
                <text class="chart-label" x="${left + bar / 2}" y="${height - 6}" text-anchor="middle">${formatDate(d.date, { weekday: 'short' })}</text>
              </g>`;
          })}
          <line class="chart-base" x1="0" x2="${width}" y1="${y(0)}" y2="${y(0)}"></line>
          ${days.some((d) => d.goal > 0) ? days.map((d, i) => html`<line class="chart-goal" x1="${slot * i}" x2="${slot * (i + 1)}" y1="${y(d.goal)}" y2="${y(d.goal)}"></line>`)
            : goal > 0 ? html`<line class="chart-goal" x1="0" x2="${width}" y1="${y(goal)}" y2="${y(goal)}"></line>` : ''}
        </svg>`;
    });
  }

  return { line, calories };
})();

window.Charts = Charts;
