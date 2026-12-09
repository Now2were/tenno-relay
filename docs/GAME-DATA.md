# Игровые данные

## События клиента Warframe

В обычной сборке проверяется наличие процесса Warframe. Сборка на Overwolf Electron подписывается на события `game_info` и `match_info` для игры `8954`. Ник берётся из события `username`. Инвентарь, ранг и валюты отображаются по мере поступления соответствующих полей GEP. При выходе из игры текущие данные очищаются. [Документация событий Warframe](https://dev.overwolf.com/ow-electron/live-game-data-gep/supported-games/warframe/)

Для локальной проверки GEP используйте Overwolf Electron и задайте `OW_CLI_EMAIL` и `OW_CLI_API_KEY` в окружении. Для установщика с GEP нужны одобрение проекта, ключ сборки Overwolf и сертификат подписи Windows. Ключи разработчика хранятся вне приложения. [Режим разработки](https://dev.overwolf.com/ow-electron/guides/dev-tools/dev-mode/) · [Подпись релиза](https://dev.overwolf.com/ow-electron/guides/dev-tools/app-signing/)

## Публичные источники

- Warframe.market v2 предоставляет каталог предметов и заявки онлайн-игроков. Клиент передаёт `User-Agent` Tenno Relay, кэширует каталог на шесть часов и заявки на минуту. Интервал между сетевыми запросами к маркету составляет не менее 400 мс. [Документация Warframe.market](https://docs.warframe.market/docs/api/orders/) · [Правила API](https://docs.warframe.market/docs/rules/overview/)
- WarframeStat.us предоставляет список активных разломов и расписание Баро Ки’Тиира. Резервный источник получает состояние мира с сервера Warframe. [WarframeStat.us](https://docs.warframestat.us/) · [Warframe Wiki](https://wiki.warframe.com/w/World_State)
- Warframe Community Developers публикуют справочник снаряжения и данные о наградах из реликвий. Справочники загружаются по мере открытия соответствующих функций. [Warframe Items, MIT](https://github.com/WFCD/warframe-items) · [Warframe Drop Data, MIT](https://github.com/WFCD/warframe-drop-data)
