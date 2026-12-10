# Игровые данные

## События клиента Warframe

В обычной сборке проверяется наличие процесса Warframe. Сборка на Overwolf Electron подписывается на `game_info` и `match_info` для игры `8954`. Ник берётся из `username`. Инвентарь, просмотренный предмет, ранг, опыт и доступные валюты отображаются по мере поступления соответствующих полей. При выходе или смене игрока текущий снимок очищается. Графики остаются в локальной истории каждого игрового ника. [Документация событий Warframe](https://dev.overwolf.com/ow-electron/live-game-data-gep/supported-games/warframe/)

## Сборка GEP

1. Установите зависимости командой `npm ci`.
2. Для запуска из исходников задайте `OW_CLI_EMAIL` и `OW_CLI_API_KEY` из одобренной учётной записи Overwolf Developer Console в окружении и выполните `npm run start:gep`. Для проверки запустите Warframe и дождитесь ника и первого снимка инвентаря.
3. Команда `npm run dist:gep:qa` создаёт установщик для первичной проверки Overwolf в `release/gep-qa/`. У него нет производственных подписей.
4. Для распространения выполните `npm run dist:gep` с `OW_CLI_EMAIL`, `OW_CLI_API_KEY`, `OW_BUILD_KEY` и настроенным сертификатом подписи Windows. Установщик сохраняется в `release/gep/`. Держите ключи разработчика вне приложения.

[Режим разработки](https://dev.overwolf.com/ow-electron/guides/dev-tools/dev-mode/) · [Подпись релиза](https://dev.overwolf.com/ow-electron/guides/dev-tools/app-signing/)

## Публичные источники

- Warframe.market v2 предоставляет каталог предметов и заявки онлайн-игроков. Клиент передаёт `User-Agent` Tenno Relay, кэширует каталог на шесть часов и заявки на минуту. Интервал между сетевыми запросами к маркету составляет не менее 400 мс. [Документация Warframe.market](https://docs.warframe.market/docs/api/orders/) · [Правила API](https://docs.warframe.market/docs/rules/overview/)
- WarframeStat.us предоставляет список активных разломов и расписание Баро Ки’Тиира. Резервный источник получает состояние мира с сервера Warframe. [WarframeStat.us](https://docs.warframestat.us/) · [Warframe Wiki](https://wiki.warframe.com/w/World_State)
- Warframe Community Developers публикуют справочник снаряжения и данные о наградах из реликвий. Справочники загружаются по мере открытия соответствующих функций. [Warframe Items, MIT](https://github.com/WFCD/warframe-items) · [Warframe Drop Data, MIT](https://github.com/WFCD/warframe-drop-data)
