// ecosystem.config.cjs — arranque con pm2.
// Pasa al proceso TODAS las variables de .env (los valores por defecto viven en
// el código). Así una variable nueva solo se agrega en .env.
//
// Tras cambiar .env, reiniciar releyendo este archivo:
//   pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save
const path = require("node:path");
const parsed = require("dotenv").config({ path: path.join(__dirname, ".env") }).parsed || {};

module.exports = {
  apps: [{
    name: "caronte",
    script: "server.mjs",
    cwd: __dirname,
    env: { ...parsed },
  }],
};
