import { Bot, InlineKeyboard, Keyboard, webhookCallback } from "grammy";

interface Env {
	BOT_TOKEN?: string;
	WEBHOOK_SECRET?: string;
	CITY_KV: KVNamespace;
}

interface ChatSettings {
	city: string;
	country?: string;
	lat?: number;
	lon?: number;
	name?: string;
	age?: number;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number, name: string): Promise<T> {
	const timer = new Promise<never>((_, reject) =>
		setTimeout(() => reject(new Error(`${name}: не ответил за ${ms} мс`)), ms),
	);
	return Promise.race([promise, timer]);
}

function getJSON<T>(url: string, name: string): Promise<T> {
	const request = fetch(url).then((res) => {
		if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
		return res.json() as Promise<T>;
	});
	return withTimeout(request, 5000, name);
}

interface OpenMeteo {
	current: { temperature_2m: number; wind_speed_10m: number; weather_code: number };
}

interface Weather {
	temp: number;
	wind: number;
	emoji: string;
}

function weatherEmoji(code: number): string {
	if (code === 0) return "☀️";
	if (code <= 3) return "⛅";
	if (code <= 48) return "🌫";
	if (code <= 67) return "🌧";
	if (code <= 77) return "❄️";
	if (code <= 82) return "🌦";
	return "⛈";
}

async function getWeather(lat = 43.24, lon = 76.89): Promise<Weather> {
	const url =
		`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
		`&current=temperature_2m,wind_speed_10m,weather_code`;
	const data = await getJSON<OpenMeteo>(url, "Погода");
	return {
		temp: data.current.temperature_2m,
		wind: data.current.wind_speed_10m,
		emoji: weatherEmoji(data.current.weather_code),
	};
}

interface GeoApi {
	results?: { name: string; country?: string; latitude: number; longitude: number }[];
}

interface Place {
	city: string;
	country?: string;
	lat: number;
	lon: number;
}

async function findCity(query: string): Promise<Place | null> {
	const url =
		"https://geocoding-api.open-meteo.com/v1/search?count=1&language=ru&name=" +
		encodeURIComponent(query);
	const data = await getJSON<GeoApi>(url, "Поиск города");
	const p = data.results?.[0];
	if (!p) return null;
	return { city: p.name, country: p.country, lat: p.latitude, lon: p.longitude };
}

async function readSettings(kv: KVNamespace, chatId: number): Promise<ChatSettings | null> {
	const raw = await kv.get(String(chatId));
	if (raw === null) return null;

	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof data !== "object" || data === null) return null;

	const d = data as Record<string, unknown>;
	if (typeof d.city !== "string" || d.city.trim() === "") return null;

	const settings: ChatSettings = { city: d.city };
	if (typeof d.country === "string") settings.country = d.country;
	if (typeof d.lat === "number" && typeof d.lon === "number") {
		settings.lat = d.lat;
		settings.lon = d.lon;
	}
	if (typeof d.name === "string") settings.name = d.name;
	if (typeof d.age === "number" && Number.isInteger(d.age)) settings.age = d.age;
	return settings;
}

async function saveSettings(kv: KVNamespace, chatId: number, s: ChatSettings): Promise<void> {
	await kv.put(String(chatId), JSON.stringify(s));
}

const ASK_CITY = "Напиши /city и свой город, например: /city Астана";

interface UsdRates {
	KZT: number;
	EUR: number;
	RUB: number;
	source: string;
}

interface ErApi {
	rates: Record<string, number>;
}
interface FawazApi {
	usd: Record<string, number>;
}

function ratesFromErApi(): Promise<UsdRates> {
	return getJSON<ErApi>("https://open.er-api.com/v6/latest/USD", "er-api").then((d) => ({
		KZT: d.rates.KZT,
		EUR: d.rates.EUR,
		RUB: d.rates.RUB,
		source: "open.er-api.com",
	}));
}

function ratesFromJsDelivr(): Promise<UsdRates> {
	const url = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json";
	return getJSON<FawazApi>(url, "jsdelivr").then((d) => ({
		KZT: d.usd.kzt,
		EUR: d.usd.eur,
		RUB: d.usd.rub,
		source: "currency-api (jsdelivr)",
	}));
}

let cache: { rates: UsdRates; at: number } | null = null;

function getRates(): Promise<UsdRates> {
	if (cache && Date.now() - cache.at < 10 * 60 * 1000) {
		return Promise.resolve(cache.rates);
	}
	return Promise.any([ratesFromErApi(), ratesFromJsDelivr()]).then((rates) => {
		cache = { rates, at: Date.now() };
		return rates;
	});
}

type Currency = "USD" | "EUR" | "RUB";

async function priceInKzt(cur: string): Promise<number> {
	if (cur !== "USD" && cur !== "EUR" && cur !== "RUB") {
		return Promise.reject(new Error(`Не знаю валюту ${cur}`));
	}
	const r = await getRates();
	if (cur === "USD") return r.KZT;
	return r.KZT / r[cur as Exclude<Currency, "USD">];
}

interface DogApi {
	message: string;
}
function getDogPhoto(): Promise<string> {
	return getJSON<DogApi>("https://dog.ceo/api/breeds/image/random", "Собаки").then((d) => d.message);
}

function getBrokenSource(): Promise<string> {
	return Promise.reject(new Error("этот источник сломан специально, для демонстрации"));
}

function flipCoin(): Promise<string> {
	return new Promise((resolve, reject) => {
		setTimeout(() => {
			if (Math.random() > 0.5) resolve("Орёл — сегодня твой день! 🍀");
			else reject(new Error("Решка — попробуй ещё раз 🙃"));
		}, 1500);
	});
}

const mainMenu = new Keyboard()
	.text("🌤 Погода").text("💱 Курс").row()
	.text("📊 Сводка").text("🐶 Собака").row()
	.text("🏁 Гонка улиток").text("🍀 Монетка").row()
	.text("🎲 Кубик").requestLocation("📍 Погода там, где я")
	.resized();

function currencyButtons(): InlineKeyboard {
	return new InlineKeyboard()
		.text("🇺🇸 USD", "rate:USD")
		.text("🇪🇺 EUR", "rate:EUR")
		.text("🇷🇺 RUB", "rate:RUB")
		.row()
		.text("❓ BTC (ошибка)", "rate:BTC");
}

function createBot(token: string, kv: KVNamespace): Bot {
	const bot = new Bot(token);

	bot.command("start", async (ctx) => {
		await ctx.reply(
			"Привет! Я бот-демонстрация промисов 🪆 Теперь живу в Cloudflare ☁️\n" +
				"Жми кнопки внизу, пиши слова вроде «погода» или «курс», " +
				"или отправь мне геолокацию.\n\n" +
				"Я умею запоминать:\n" +
				"/city Астана — твой город (для погоды)\n" +
				"/name Дамира — как к тебе обращаться\n" +
				"/age 30 — возраст\n" +
				"/me — что я о тебе помню\n" +
				"/forget — забыть всё",
			{ reply_markup: mainMenu },
		);
	});

	bot.command("city", async (ctx) => {
		const query = ctx.match.trim();
		if (!query) return ctx.reply("Напиши город после команды, например: /city Астана");

		const place = await findCity(query);
		if (!place) return ctx.reply(`Не нашла город «${query}» 🤔 Проверь написание`);

		const old = await readSettings(kv, ctx.chat.id);
		await saveSettings(kv, ctx.chat.id, {
			...old,
			city: place.city,
			country: place.country,
			lat: place.lat,
			lon: place.lon,
		});
		await ctx.reply(`📍 Запомнила: ${place.city}${place.country ? `, ${place.country}` : ""}`);
	});

	bot.command("name", async (ctx) => {
		const name = ctx.match.trim();
		if (!name) return ctx.reply("Напиши имя после команды, например: /name Дамира");
		const old = await readSettings(kv, ctx.chat.id);
		if (!old) return ctx.reply(`Сначала город. ${ASK_CITY}`);
		await saveSettings(kv, ctx.chat.id, { ...old, name: name.slice(0, 40) });
		await ctx.reply(`Приятно познакомиться, ${name}! 👋`);
	});

	bot.command("age", async (ctx) => {
		const age = Number(ctx.match.trim());
		if (!Number.isInteger(age) || age < 1 || age > 120) {
			return ctx.reply("Напиши возраст числом, например: /age 30");
		}
		const old = await readSettings(kv, ctx.chat.id);
		if (!old) return ctx.reply(`Сначала город. ${ASK_CITY}`);
		await saveSettings(kv, ctx.chat.id, { ...old, age });
		await ctx.reply(`Запомнила: ${age} 🎂`);
	});

	bot.command("me", async (ctx) => {
		const s = await readSettings(kv, ctx.chat.id);
		if (!s) return ctx.reply(`Я пока ничего о тебе не знаю. ${ASK_CITY}`);
		await ctx.reply(
			"🧠 Вот что я помню:\n" +
				`Город: ${s.city}\n` +
				`Страна: ${s.country ?? "—"}\n` +
				`Имя: ${s.name ?? "— (/name)"}\n` +
				`Возраст: ${s.age ?? "— (/age)"}`,
		);
	});

	bot.command("forget", async (ctx) => {
		await kv.delete(String(ctx.chat.id));
		await ctx.reply("🧹 Всё забыла. Начнём заново? /city и твой город");
	});

	bot.hears(/погод/i, async (ctx) => {
		const s = await readSettings(kv, ctx.chat.id);
		if (!s) return ctx.reply(ASK_CITY);

		await ctx.replyWithChatAction("typing");
		const place = s.lat !== undefined && s.lon !== undefined ? s : await findCity(s.city);
		if (!place || place.lat === undefined || place.lon === undefined) return ctx.reply(ASK_CITY);

		const [w, usd] = await Promise.all([getWeather(place.lat, place.lon), priceInKzt("USD")]);
		const hello = s.name ? `${s.name}, в` : "В";
		await ctx.reply(
			`${w.emoji} ${hello} городе ${s.city} ${w.temp} °C, ветер ${w.wind} км/ч\n` +
				`💵 Заодно курс: 1 USD = ${usd.toFixed(2)} ₸`,
		);
	});

	bot.hears(/курс|валют|доллар|тенге/i, async (ctx) => {
		const rates = await getRates();
		await ctx.reply(
			`💱 1 USD = ${rates.KZT.toFixed(2)} ₸\nИсточник (кто ответил первым): ${rates.source}\n\nВыбери валюту:`,
			{ reply_markup: currencyButtons() },
		);
	});

	bot.callbackQuery(/^rate:(\w+)$/, async (ctx) => {
		const cur = ctx.match[1];
		try {
			const price = await priceInKzt(cur);
			await ctx.editMessageText(`💱 1 ${cur} = ${price.toFixed(2)} ₸`, {
				reply_markup: currencyButtons(),
			});
			await ctx.answerCallbackQuery();
		} catch (err) {
			await ctx.answerCallbackQuery({ text: `❌ ${(err as Error).message}`, show_alert: true });
		}
	});

	bot.hears(/сводк/i, async (ctx) => {
		const msg = await ctx.reply("⏳ Опрашиваю 4 источника одновременно…");

		const results = await Promise.allSettled([
			getWeather(),
			getRates(),
			getDogPhoto(),
			getBrokenSource(),
		]);
		const names = ["Погода", "Курсы", "Собаки", "Сломанный API"];

		const lines = results.map((r, i) =>
			r.status === "fulfilled"
				? `✅ ${names[i]}: ответил`
				: `❌ ${names[i]}: ${(r.reason as Error).message}`,
		);
		const ok = results.filter((r) => r.status === "fulfilled").length;

		await ctx.api.editMessageText(
			ctx.chat.id,
			msg.message_id,
			`📊 Сводка (${ok} из ${results.length} ответили)\n\n${lines.join("\n")}`,
		);
	});

	bot.hears(/собак|пёс|пес|dog/i, async (ctx) => {
		await ctx.replyWithChatAction("upload_photo");
		const url = await getDogPhoto();
		await ctx.replyWithPhoto(url, { caption: "🐶 Случайная собака из dog.ceo" });
	});

	bot.hears(/гонк/i, async (ctx) => {
		const snails = ["🐌 Тимур", "🐌 Айгерим", "🐌 Бекзат"];
		const msg = await ctx.reply(`🏁 Старт!\n${snails.join("\n")}`);

		const runs = snails.map((name) => {
			const time = 1000 + Math.random() * 3000;
			return sleep(time).then(() => ({ name, time }));
		});

		const winner = await Promise.race(runs);
		await ctx.api.editMessageText(
			ctx.chat.id,
			msg.message_id,
			`🏆 Победила ${winner.name} за ${(winner.time / 1000).toFixed(1)} с!\nЖдём остальных…`,
		);

		const all = await Promise.all(runs);
		const table = all
			.sort((a, b) => a.time - b.time)
			.map((r, i) => `${i + 1}. ${r.name} — ${(r.time / 1000).toFixed(1)} с`)
			.join("\n");
		await ctx.api.editMessageText(ctx.chat.id, msg.message_id, `🏁 Финиш!\n\n${table}`);
	});

	bot.hears(/монет|удач/i, async (ctx) => {
		await ctx.reply("🪙 Подбрасываю…");
		return flipCoin()
			.then((text) => ctx.reply(`✅ ${text}`))
			.catch((err: Error) => ctx.reply(`❌ ${err.message}`))
			.finally(() => ctx.reply("Монетка упала. Ещё раз? Напиши «монетка»"));
	});

	bot.hears(/кубик|🎲/i, async (ctx) => {
		const dice = await ctx.replyWithDice("🎲");
		await sleep(4000);
		const value = dice.dice.value;
		await ctx.reply(value === 6 ? "🎉 Шестёрка! Джекпот!" : `Выпало ${value}`);
	});

	bot.on("message:location", async (ctx) => {
		const { latitude, longitude } = ctx.message.location;
		const w = await getWeather(latitude, longitude);
		await ctx.reply(`📍 У тебя сейчас ${w.emoji} ${w.temp} °C, ветер ${w.wind} км/ч`);
	});

	bot.on("message:text", (ctx) =>
		ctx.reply("Не поняла 🤔 Попробуй: погода, курс, сводка, собака, гонка, монетка, кубик", {
			reply_markup: mainMenu,
		}),
	);

	bot.catch(async (err) => {
		console.error("Ошибка:", err.error);
		await err.ctx.reply("😵 Что-то пошло не так, попробуй ещё раз").catch(() => {});
	});

	return bot;
}

const SECRET_FORMAT = /^[A-Za-z0-9_-]{1,256}$/;

let handler: ((req: Request) => Promise<Response>) | null = null;
let bot: Bot | null = null;

function text(body: string, status = 200): Response {
	return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

const HOW_TO_ADD =
	"dash.cloudflare.com → Workers & Pages → my-bot → Settings → Variables and Secrets → Add → Type: Secret.";

export default {
	async fetch(request, env) {
		const token = env.BOT_TOKEN;
		const secret = env.WEBHOOK_SECRET;
		if (!token) return text(`Нет секрета BOT_TOKEN. Добавьте его: ${HOW_TO_ADD}`, 500);
		if (!secret || !SECRET_FORMAT.test(secret)) {
			return text(
				`Нет секрета WEBHOOK_SECRET (или в нём недопустимые символы: можно только латиницу, цифры, _ и -). ` +
					`Добавьте его: ${HOW_TO_ADD}`,
				500,
			);
		}

		if (!bot || !handler) {
			bot = createBot(token, env.CITY_KV);
			handler = webhookCallback(bot, "cloudflare-mod", {
				secretToken: secret,
				onTimeout: "return",
			});
		}

		const url = new URL(request.url);

		if (url.pathname === "/webhook" && request.method === "POST") {
			return handler(request);
		}

		if (url.pathname === "/setup") {
			const webhookUrl = `${url.origin}/webhook`;
			await bot.api.setWebhook(webhookUrl, {
				secret_token: secret,
				allowed_updates: ["message", "callback_query"],
				drop_pending_updates: true,
			});
			const me = await bot.api.getMe();
			return text(`✅ Webhook подключён: ${webhookUrl}\nБот @${me.username} теперь живёт в Cloudflare.`);
		}

		return text("🤖 my-bot работает. Сообщения от Telegram принимаются на /webhook");
	},
} satisfies ExportedHandler<Env>;
