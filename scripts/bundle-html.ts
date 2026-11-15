// One self-contained HTML file with the whole game, to hand over as an attachment.
// Run after `bun run build`; writes web/dist/moon.html.
const dir = `${import.meta.dir}/../web`;
const strip = (js: string) => js.replace(/\n\/\/# sourceMappingURL=.*$/m, "").replace(/<\/script/gi, "<\\/script");
const main = strip(await Bun.file(`${dir}/dist/main.js`).text());
const worker = strip(await Bun.file(`${dir}/dist/mesher.worker.js`).text());
let html = await Bun.file(`${dir}/index.html`).text();
// The bug widget loads from the board's server, which a single file must not do.
html = html.replace(/<!-- The board's bug report widget[^\n]*\n<script>[^\n]*<\/script>\n/, "");
const boot = `<script type="text/plain" id="moon-worker">${worker}</script>
<script>window.MOON_WORKER_URL = URL.createObjectURL(new Blob([document.getElementById("moon-worker").textContent], { type: "text/javascript" }));</script>
<script type="module">${main}</script>`;
html = html.replace('<script type="module" src="dist/main.js"></script>', () => boot);
if (/https?:\/\//.test(html.replace(/https?:\/\/(www\.w3\.org|threejs\.org)[^"' )]*/g, ""))) console.warn("note: the file still names an outside address");
await Bun.write(`${dir}/dist/moon.html`, html);
console.log(`web/dist/moon.html ${(html.length / 1024).toFixed(0)} KB`);
