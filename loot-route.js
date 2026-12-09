const storageKey = 'relay:loot-goals';
const chanceFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const fold = name => name.trim().replace(/\s+/g, ' ').toLowerCase();

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export function mountLootRoute(screen, api, read, write) {
  const saved = read(storageKey, []);
  const goals = Array.isArray(saved) ? saved.filter(goal => typeof goal?.name === 'string').slice(0, 6) : [];
  let latestRoute = 0;
  let latestSearch = 0;
  let suggestionsTimer;
  const layout = node('section', 'loot-layout');
  layout.innerHTML = `
    <section class="panel loot-goals">
      <header><h2>Цели</h2><p class="muted">Добавьте до шести наград. Отмечайте полученные предметы, чтобы пересчитать маршрут.</p></header>
      <form class="loot-form">
        <label for="loot-name">Название награды</label>
        <div><input id="loot-name" name="name" type="search" list="loot-suggestions" maxlength="150" required placeholder="Например, Steel Fiber"><button type="submit">Добавить</button></div>
        <datalist id="loot-suggestions"></datalist>
      </form>
      <p class="loot-message muted" role="status"></p>
      <ul class="loot-targets" aria-label="Цели маршрута"></ul>
    </section>
    <section class="panel loot-results">
      <header><h2>План фарма</h2><p class="muted">Минимум разных таблиц наград для оставшихся целей. Шанс указан за одну награду выбранной ротации.</p></header>
      <div class="loot-steps" aria-live="polite"></div>
      <p class="loot-source muted">Источник: таблицы миссий Warframe для ПК, снимок от 10 декабря 2026 года.</p>
    </section>`;
  screen.append(layout);

  const form = layout.querySelector('form');
  const input = form.elements.name;
  const suggestions = layout.querySelector('#loot-suggestions');
  const message = layout.querySelector('.loot-message');
  const targets = layout.querySelector('.loot-targets');
  const results = layout.querySelector('.loot-steps');

  async function renderPlan() {
    const revision = ++latestRoute;
    const pending = goals.filter(goal => !goal.done).map(goal => goal.name);
    if (!pending.length) {
      results.replaceChildren(node('p', 'empty', goals.length ? 'Все цели отмечены как полученные.' : 'Добавьте награды, чтобы увидеть подходящие миссии и ротации.'));
      return;
    }

    results.textContent = 'Подбираем маршрут…';
    try {
      const { steps, unavailable } = await api.lootRoute(pending);
      if (revision !== latestRoute || !layout.isConnected) return;
      results.replaceChildren();
      const list = node('ol', 'loot-step-list');
      for (const [index, step] of steps.entries()) {
        const row = node('li', 'loot-step');
        const head = node('div', 'loot-step-head');
        head.append(node('span', 'loot-step-index', String(index + 1).padStart(2, '0')));
        const mission = node('div');
        mission.append(node('h3', '', `${step.planet} / ${step.node}`), node('p', 'muted', step.mission));
        head.append(mission, node('span', 'loot-rotation', step.rotation === '—' ? 'Награда миссии' : `Ротация ${step.rotation}`));
        const rewards = node('ul', 'loot-rewards');
        for (const reward of step.rewards) {
          const entry = node('li');
          entry.append(node('span', '', reward.name), node('strong', '', `${chanceFormat.format(reward.chance)} %`));
          rewards.append(entry);
        }
        row.append(head, rewards);
        list.append(row);
      }
      if (steps.length) results.append(list);
      if (unavailable.length) {
        const missing = pending.filter(name => unavailable.includes(fold(name)));
        results.append(node('p', 'empty', `В таблицах наград миссий не найдены: ${missing.join(', ')}.`));
      }
    } catch {
      if (revision === latestRoute && layout.isConnected) results.textContent = 'Не удалось рассчитать маршрут.';
    }
  }

  function renderGoals() {
    targets.replaceChildren();
    for (const [index, goal] of goals.entries()) {
      const row = node('li', goal.done ? 'is-completed' : '');
      const label = node('label');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(goal.done);
      checkbox.setAttribute('aria-label', `${goal.name}: получено`);
      checkbox.addEventListener('change', () => {
        goal.done = checkbox.checked;
        row.classList.toggle('is-completed', goal.done);
        save();
      });
      label.append(checkbox, node('span', '', goal.name));
      const remove = node('button', 'loot-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Убрать ${goal.name}`);
      remove.addEventListener('click', () => {
        goals.splice(index, 1);
        renderGoals();
        save();
        input.focus();
      });
      row.append(label, remove);
      targets.append(row);
    }
  }

  function save() {
    message.textContent = write(storageKey, goals) ? '' : 'Не удалось сохранить цели на диске.';
    void renderPlan();
  }

  input.addEventListener('input', () => {
    clearTimeout(suggestionsTimer);
    const revision = ++latestSearch;
    suggestionsTimer = setTimeout(async () => {
      try {
        const matches = await api.lootGoals(input.value);
        if (revision !== latestSearch || !layout.isConnected) return;
        suggestions.replaceChildren(...matches.map(match => Object.assign(node('option'), { value: match })));
      } catch { suggestions.replaceChildren(); }
    }, 100);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (goals.length >= 6) { message.textContent = 'Уберите одну цель, чтобы добавить другую.'; return; }
    const query = input.value.trim();
    if (!query) return;
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
      const matches = await api.lootGoals(query);
      if (!layout.isConnected) return;
      const name = matches.find(match => fold(match) === fold(query)) ?? (matches.length === 1 ? matches[0] : null);
      if (!name) {
        message.textContent = matches.length ? 'Выберите точное название из подсказок.' : 'Награда не найдена в таблицах миссий.';
        return;
      }
      if (goals.some(goal => fold(goal.name) === fold(name))) { message.textContent = 'Такая цель уже добавлена.'; return; }
      goals.push({ name, done: false });
      input.value = '';
      ++latestSearch;
      suggestions.replaceChildren();
      renderGoals();
      save();
    } catch {
      message.textContent = 'Не удалось проверить название награды.';
    } finally { submit.disabled = false; }
  });

  renderGoals();
  void renderPlan();
}
