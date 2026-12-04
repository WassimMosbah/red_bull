const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
// HTML lu une seule fois au démarrage : aucune I/O ni allocation par requête.
const HTML = fs.readFileSync(path.join(__dirname, "index.html"));
const ORDERS_FILE = path.join(__dirname, "orders.json");
const IMAGES_DIR = path.join(__dirname, "images");
const FREE_FROM = 2500;
const MAX_QTY = 96;

const SHIPPING = { standard: 490, express: 890 };
const CATALOG = {
  "energy-drink": { name: "Red Bull Energy Drink", price: 179 },
  sugarfree: { name: "Red Bull Sugarfree", price: 179 },
  zero: { name: "Red Bull Zero", price: 179 },
  plus: { name: "Red Bull Plus", price: 229 },
  red: { name: "Red Bull Red Edition", price: 199 },
  yellow: { name: "Red Bull Yellow Edition", price: 199 },
  blue: { name: "Red Bull Blue Edition", price: 199 },
  green: { name: "Red Bull Green Edition", price: 199 },
  peach: { name: "Red Bull Peach Edition", price: 199 },
  amber: { name: "Red Bull Amber Edition", price: 199 },
  coconut: { name: "Red Bull Coconut Edition", price: 199 },
  summer: { name: "Red Bull Summer Edition", price: 199 },
  winter: { name: "Red Bull Winter Edition", price: 199 },
  "bitter-lemon": { name: "Organics Bitter Lemon", price: 199 },
  "ginger-ale": { name: "Organics Ginger Ale", price: 199 },
  lemon: { name: "Organics Lemon", price: 199 },
  tonic: { name: "Organics Tonic", price: 199 },
  cola: { name: "Organics Cola", price: 199 },
};

// Historique des commandes (200 dernières), chargé au démarrage.
let orders = [];
try {
  orders = JSON.parse(fs.readFileSync(ORDERS_FILE, "utf8"));
} catch (e) {
  orders = [];
}

const sendJSON = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
};

const isDigits = (s, len) =>
  s.length === len && Array.from(s).every((ch) => ch >= "0" && ch <= "9");
const text = (v, min, max) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length >= min && s.length <= max ? s : null;
};

const checkout = (req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 8192) {
      res.writeHead(413);
      res.end();
      req.destroy();
    }
  });
  req.on("end", () => {
    let data;
    try {
      data = JSON.parse(body);
    } catch (e) {
      return sendJSON(res, 400, { error: "Requête invalide." });
    }

    const bad = (msg) => sendJSON(res, 400, { error: msg });
    if (!Array.isArray(data.items) || !data.items.length) return bad("Votre panier est vide.");

    let subtotal = 0;
    let count = 0;
    const seen = new Set();
    const lines = [];
    for (const item of data.items) {
      const product = item ? CATALOG[item.id] : null;
      const qty = item ? Number(item.qty) : NaN;
      if (!product) return bad("Produit inconnu.");
      if (!Number.isInteger(qty) || qty < 1 || qty > 48) return bad("Quantité invalide.");
      if (seen.has(item.id)) return bad("Produit présent en double.");
      seen.add(item.id);
      subtotal += product.price * qty;
      count += qty;
      lines.push({ id: item.id, name: product.name, qty, unit: product.price });
    }
    if (count > MAX_QTY) return bad("Trop d'articles dans la commande.");

    const c = data.customer || {};
    const email = text(c.email, 5, 120);
    const name = text(c.name, 3, 80);
    const address = text(c.address, 5, 120);
    const zip = text(c.zip, 5, 5);
    const city = text(c.city, 2, 60);
    const at = email ? email.indexOf("@") : -1;
    const domain = at > 0 ? email.slice(at + 1) : "";
    if (
      !email ||
      at < 1 ||
      email.indexOf("@", at + 1) !== -1 ||
      email.includes(" ") ||
      !domain.includes(".") ||
      domain.startsWith(".") ||
      domain.endsWith(".")
    ) {
      return bad("Adresse e-mail invalide.");
    }
    if (!name) return bad("Nom invalide.");
    if (!address) return bad("Adresse invalide.");
    if (!zip || !isDigits(zip, 5)) return bad("Code postal invalide.");
    if (!city) return bad("Ville invalide.");

    const mode = data.delivery === "express" ? "express" : "standard";
    const shipping =
      mode === "express" ? SHIPPING.express : subtotal >= FREE_FROM ? 0 : SHIPPING.standard;
    const last4 = typeof data.cardLast4 === "string" ? data.cardLast4 : "";
    if (!isDigits(last4, 4)) return bad("Carte invalide.");
    if (data.terms !== true) return bad("Vous devez accepter les conditions générales de vente.");

    const order = {
      id:
        "RB-" +
        Date.now().toString(36).slice(-4).toUpperCase() +
        Math.random().toString(36).slice(2, 5).toUpperCase(),
      at: new Date().toISOString(),
      lines,
      subtotal,
      shipping,
      total: subtotal + shipping,
      delivery: mode,
      cardLast4: last4,
      termsAccepted: true,
      customer: { email, name, address, zip, city },
    };
    orders.push(order);
    if (orders.length > 200) orders = orders.slice(-200);
    fs.writeFile(ORDERS_FILE, JSON.stringify(orders, null, 2), () => {});

    sendJSON(res, 201, {
      id: order.id,
      subtotal,
      shipping,
      total: order.total,
      delivery: mode,
      last4,
      eta: mode === "express" ? [1, 2] : [3, 5],
    });
  });
};

http
  .createServer((req, res) => {
    const url = req.url.split("?")[0];

    if (req.method === "POST" && url === "/api/checkout") return checkout(req, res);

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, {
        "Allow": "GET, HEAD, POST",
        "Content-Type": "application/json; charset=utf-8",
      });
      return res.end(JSON.stringify({ error: "Méthode non autorisée." }));
    }

    if (url.startsWith("/images/")) {
      const file = path.basename(url);
      if (!file.endsWith(".jpg")) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not Found");
      }
      return fs.readFile(path.join(IMAGES_DIR, file), (err, buf) => {
        if (err) {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          return res.end("Not Found");
        }
        res.writeHead(200, {
          "Content-Type": "image/jpeg",
          "Content-Length": buf.length,
          "Cache-Control": "public, max-age=604800",
        });
        res.end(req.method === "HEAD" ? undefined : buf);
      });
    }

    if (url !== "/" && url !== "/index.html") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": HTML.length,
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : HTML);
  })
  .listen(PORT, () => {
    const ram = (process.memoryUsage().rss / 1048576).toFixed(1);
    console.log(`Red Bull — http://localhost:${PORT} (RSS ${ram} Mo)`);
  });
