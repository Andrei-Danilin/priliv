# Подключение Google Drive

Делается один раз владельцем приложения. Нужен только **Client ID**: это открытый идентификатор, он лежит в `js/config.js`. Client secret приложению не нужен, никуда его не копируй.

1. [Создай проект](https://console.cloud.google.com/projectcreate) в Google Cloud, например `priliv`. Дальше следи, чтобы вверху был выбран он.
2. Включи [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com): кнопка Enable.
3. Открой [Google Auth Platform → Branding](https://console.cloud.google.com/auth/branding), нажми Get started. Название приложения — «Прилив», почта — своя, Audience — **External**.
4. [Data Access](https://console.cloud.google.com/auth/scopes) → Add or remove scopes → `https://www.googleapis.com/auth/drive.file` → Save. Больше никаких прав.
5. В [Branding](https://console.cloud.google.com/auth/branding) укажи адрес приложения `https://andrei-danilin.github.io/priliv/` и политики `https://andrei-danilin.github.io/priliv/privacy.html`: без них Publish app не нажимается. Затем [Audience](https://console.cloud.google.com/auth/audience) → **Publish app**. В режиме Testing войти могут только добавленные вручную люди, а согласие сбрасывается каждые 7 дней.
6. [Clients](https://console.cloud.google.com/auth/clients) → Create client → **Web application**. В Authorized redirect URIs добавь адрес приложения с косой чертой на конце: `https://andrei-danilin.github.io/priliv/`. Для локальной проверки добавь ещё `http://localhost:8080/`. Authorized JavaScript origins оставь пустым.
7. Скопируй Client ID (`….apps.googleusercontent.com`) в `js/config.js`. Новый адрес начинает работать через срок от 5 минут до нескольких часов.

## Как это устроено

- Право `drive.file` открывает приложению только файлы, которые оно само создало. Остальной Drive ему не виден.
- Вход — переход на `accounts.google.com` в том же окне. Скриптов Google в приложении нет.
- Без сервера Google даёт только временный токен, примерно на час. Когда он истёк, правки остаются на устройстве, а вверху появляется «Войти в Google»: одно касание, и они уходят.
- Google называет такой вход (implicit flow) менее надёжным, чем вход со скриптом или сервером. Здесь это принято осознанно: скрипт Google потребовал бы ослабить CSP, токен короткий и даёт доступ только к зашифрованным файлам приложения.
- Токен убирается из адреса страницы сразу, принимается только со своей отметкой `state` и хранится зашифрованным паролем приложения.
- Каждое устройство пишет в свой файл `priliv-data-….enc.json` и читает все. У Drive нет описанной условной записи, и общий файл два устройства могли бы затереть.
- Файл с Drive можно скачать и восстановить через «Восстановить из копии»: формат тот же.

## Переход с GitHub

1. «Настройки» → «Перейти на Google Drive». Приложение сначала забирает всё свежее с GitHub, потом открывает вход.
2. Подключение меняется, только когда Drive ответил. Отказ или ошибка оставляют GitHub подключённым.
3. Файл на GitHub не меняется и остаётся копией на день перехода. Другие устройства переведи тоже: оставшись на GitHub, они не увидят новых изменений.
4. Вернуться можно через «Перейти на GitHub», токен заново не нужен. Данные объединятся по записям, победит более поздняя правка.
5. Агент через MCP работает только с GitHub.
