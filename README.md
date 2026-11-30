# my-bot

Telegram-бот из ДЗ 9 (все варианты Promise), переселённый в Cloudflare Worker.
Telegram сам присылает сообщения на адрес Worker (webhook), поэтому бот работает при выключенном ноутбуке.

Бот: @damiraspromisesbot

## Что умеет

- погода и курс одновременно (Promise.all), курс, сводка (allSettled), гонка улиток (race), курс из двух зеркал (any), монетка (new Promise + then/catch/finally), собака, кубик, погода по геолокации
- помнит настройки чата в Workers KV (`my-bot-memory`, привязка `CITY_KV`):
  - `/city Астана` — город (и страна, её бот находит сам)
  - `/name Дамира` — имя
  - `/age 30` — возраст
  - `/me` — что бот помнит
  - `/forget` — стереть всё
- «погода» берёт город из KV; если города нет или запись в KV испорчена, бот не падает, а просит `/city`

## Секреты

В коде их нет. Они лежат в dash.cloudflare.com → Workers & Pages → my-bot → Settings → Variables and Secrets:

- `BOT_TOKEN` — токен от @BotFather
- `WEBHOOK_SECRET` — пароль для webhook (латиница, цифры, `_` и `-`)

После добавления или смены `WEBHOOK_SECRET` нужно один раз открыть `https://my-bot.<аккаунт>.workers.dev/setup`.

## Деплой

Репозиторий подключён к Workers Builds: после `git push` в ветку `main` Cloudflare сам собирает и выкладывает новую версию.
