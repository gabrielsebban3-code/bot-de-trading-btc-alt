// Petite appli locale « Analyse » : une page avec un gros bouton qui lance l'outil d'analyse de marché
// (Claude Code et ses agents, dans le dossier mon-analyse), montre l'avancement, puis le petit rapport.
// Tourne UNIQUEMENT sur le PC de Gabriel (127.0.0.1), jamais sur GitHub Actions. Lancée par Analyse.bat.
// Usage : node scripts/analyse-app.mjs [--dossier "…\mon-analyse"] [--port 8765] [--claude chemin\claude.exe] [--sans-navigateur]
//
// Le déroulé (étapes, vérifications, arrêts pour ton accord) vient de mon-analyse/lancement.md, lu à chaque lancement :
// si tu modifies ce fichier, l'appli suit. L'appli ne modifie elle-même aucun fichier de mon-analyse ; ce sont les agents
// de l'outil qui écrivent dans analyse/, comme quand tu colles le message dans Claude Code.
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir, stat, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, normalize, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { construire, normaliser } from './publier-analyse.mjs';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DONNEES = join(RACINE, 'data');
const FICHIER_ETAT = join(DONNEES, 'analyse-app.json');
const JOURNAL = join(DONNEES, 'analyse-journal.jsonl');

// Ce que l'appli ajoute au message de lancement : Claude tourne sans fenêtre, il doit donc dire clairement quand il attend.
export const CONSIGNE_SANS_ECRAN = `

(Consigne de l'appli « Analyse » : tu tournes sans fenêtre de discussion. Quand le déroulé te demande de me montrer des fichiers et d'attendre mon accord ou ma décision, ne recopie pas les fichiers (je les lis dans l'appli) : termine ton message par une ligne qui commence par « EN ATTENTE : » suivie, en une phrase simple, de ce que je dois décider. Quand toute l'analyse est finie, termine par une ligne « TERMINÉ ».)`;

// Les deux messages de lancement.md : « Nouvelle analyse » et « Reprise ».
export function messagesLancement(texte) {
  const sections = {};
  let nom = null;
  for (const l of String(texte ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = l.match(/^##\s+(.+)$/);
    if (t) { nom = normaliser(t[1]); sections[nom] = []; continue; }
    if (nom) sections[nom].push(l);
  }
  const trouver = mot => {
    const k = Object.keys(sections).find(s => s.startsWith(mot));
    return k ? sections[k].join('\n').trim() : null;
  };
  return { nouvelle: trouver('NOUVELLE ANALYSE'), reprise: trouver('REPRISE') };
}

// Dernière ligne « EN ATTENTE : … » d'un message de Claude.
export function lireAttente(texte) {
  const lignes = String(texte ?? '').split(/\r?\n/).map(l => l.replace(/^[\s*_>#-]+/, '').trim());
  for (let i = lignes.length - 1; i >= 0; i--) {
    const m = lignes[i].match(/^EN ATTENTE\s*:\s*(.*)$/i);
    if (m) return m[1].replace(/[*_]+$/, '').trim() || 'Ton accord pour continuer.';
  }
  return null;
}

function args(argv) {
  const o = { dossier: join(homedir(), 'Documents', 'Nouveau dossier', 'mon-analyse'), port: 8765, claude: null, navigateur: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dossier') o.dossier = argv[++i];
    else if (argv[i] === '--port') o.port = Number(argv[++i]);
    else if (argv[i] === '--claude') o.claude = argv[++i];
    else if (argv[i] === '--sans-navigateur') o.navigateur = false;
  }
  return o;
}

function trouverClaude() {
  const candidats = [join(homedir(), '.local', 'bin', 'claude.exe'), join(homedir(), '.local', 'bin', 'claude')];
  for (const c of candidats) if (existsSync(c)) return c;
  try { return execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim() || null; } catch { return null; }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

export function creerAppli({ dossier, claude, commande = null }) {
  const dossierAnalyse = join(dossier, 'analyse');
  // etape : repos | en-cours | attente | termine | erreur | interrompu
  let etat = { etape: 'repos', sessionId: null, depuis: null, attente: null, dernierMessage: null, activite: [], erreur: null };
  let enfant = null;

  const sauver = () => writeFile(FICHIER_ETAT, JSON.stringify({ ...etat, activite: etat.activite.slice(-30) }, null, 1)).catch(() => {});
  const activite = texte => {
    const t = String(texte).replace(/\s+/g, ' ').trim();
    if (!t) return;
    etat.activite.push({ a: new Date().toISOString(), t: t.length > 240 ? `${t.slice(0, 237)}…` : t });
    if (etat.activite.length > 60) etat.activite.splice(0, etat.activite.length - 60);
  };

  async function charger() {
    try {
      const e = JSON.parse(await readFile(FICHIER_ETAT, 'utf8'));
      // L'appli a été fermée pendant que l'analyse tournait : elle s'est arrêtée avec elle.
      if (e.etape === 'en-cours') { e.etape = 'interrompu'; e.erreur = 'L’appli a été fermée pendant l’analyse. Tu peux la reprendre.'; }
      etat = { ...etat, ...e };
    } catch { /* premier lancement */ }
  }

  function lancer(message, reprendre) {
    const argsClaude = commande ? [...commande.args] : [
      '-p', message,
      '--output-format', 'stream-json', '--verbose',
      // Mode automatique : Claude Code vérifie lui-même chaque action risquée ; recherches et lectures web autorisées d'office.
      '--permission-mode', 'auto',
      '--allowedTools', 'WebSearch', 'WebFetch', 'Agent', 'Task', 'Read', 'Glob', 'Grep', 'Write', 'Edit',
    ];
    if (!commande && reprendre && etat.sessionId) argsClaude.push('--resume', etat.sessionId);
    if (commande) argsClaude.push(message);
    etat = { ...etat, etape: 'en-cours', depuis: new Date().toISOString(), attente: null, erreur: null };
    if (!reprendre) { etat.sessionId = null; etat.activite = []; etat.dernierMessage = null; }
    activite(reprendre ? 'Suite de l’analyse lancée.' : 'Analyse lancée.');
    sauver();

    enfant = spawn(commande ? commande.exe : claude, argsClaude, { cwd: dossier, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let reste = '';
    let resultat = null;
    enfant.stdout.setEncoding('utf8');
    enfant.stdout.on('data', morceau => {
      reste += morceau;
      const lignes = reste.split('\n');
      reste = lignes.pop();
      for (const l of lignes) {
        if (!l.trim()) continue;
        appendFile(JOURNAL, l + '\n').catch(() => {});
        let ev;
        try { ev = JSON.parse(l); } catch { activite(l); continue; }
        // Toujours la dernière session : c'est elle que « Continuer » reprend.
        if (ev.session_id) etat.sessionId = ev.session_id;
        if (ev.type === 'assistant') {
          for (const c of ev.message?.content ?? []) {
            if (c.type === 'text') { activite(c.text); etat.dernierMessage = c.text; }
            else if (c.type === 'tool_use') activite(decrireOutil(c));
          }
        } else if (ev.type === 'result') {
          resultat = ev;
        }
      }
      sauver();
    });
    let erreurs = '';
    enfant.stderr.setEncoding('utf8');
    enfant.stderr.on('data', t => { erreurs = (erreurs + t).slice(-2000); });
    enfant.on('error', e => { etat.etape = 'erreur'; etat.erreur = `Claude Code n’a pas pu démarrer : ${e.message}`; enfant = null; sauver(); });
    enfant.on('close', async code => {
      enfant = null;
      etat.finLe = new Date().toISOString();
      if (etat.etape !== 'en-cours') return sauver();
      const texte = resultat?.result ?? etat.dernierMessage ?? '';
      if (texte) etat.dernierMessage = texte;
      const statut = normaliser((await construire(dossierAnalyse).catch(() => null))?.statut ?? '');
      if (code !== 0 || resultat?.is_error) {
        etat.etape = 'erreur';
        etat.erreur = resultat?.result || erreurs.trim() || `Claude Code s’est arrêté (code ${code}).`;
      } else if (/^\s*TERMIN/im.test(texte.split(/\r?\n/).slice(-3).join('\n')) || statut.startsWith('TERMINE')) {
        etat.etape = 'termine';
      } else {
        etat.etape = 'attente';
        etat.attente = lireAttente(texte) || 'L’analyse s’est arrêtée et attend ta réponse.';
      }
      activite(etat.etape === 'termine' ? 'Analyse terminée.' : etat.etape === 'attente' ? `En attente : ${etat.attente}` : `Arrêt : ${etat.erreur}`);
      sauver();
    });
  }

  function arreter() {
    if (!enfant) return;
    const pid = enfant.pid;
    etat.etape = 'interrompu';
    etat.erreur = 'Analyse arrêtée à ta demande. Tu peux la reprendre.';
    activite('Analyse arrêtée.');
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else enfant.kill('SIGTERM');
    } catch { /* déjà fini */ }
    sauver();
  }

  async function lireCorps(req) {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 20000) throw new Error('trop long'); }
    return s ? JSON.parse(s) : {};
  }

  async function api(req, res, chemin) {
    const repondre = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    if (chemin === '/api/etat' && req.method === 'GET') {
      let donnees = null;
      try { donnees = await construire(dossierAnalyse); } catch (e) { donnees = { erreur: e.message }; }
      // Une analyse lancée ailleurs (dans Claude Code) écrit peut-être en ce moment.
      let ailleurs = false;
      if (!enfant) {
        try {
          const t = (await stat(join(dossierAnalyse, 'etat.md'))).mtimeMs;
          // Modifié il y a moins de 3 min, et pas par la dernière analyse lancée ici.
          ailleurs = Date.now() - t < 3 * 60 * 1000 && !(etat.finLe && t <= Date.parse(etat.finLe) + 5000);
        } catch { /* pas de etat.md */ }
      }
      return repondre(200, { appli: { ...etat, activite: etat.activite.slice(-12) }, ailleurs, donnees });
    }
    if (req.method !== 'POST') return repondre(405, { erreur: 'Méthode non permise' });
    // Seule la page de l'appli peut lancer quelque chose (pas un autre site ouvert dans le navigateur).
    const origine = req.headers.origin;
    if (origine && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origine)) return repondre(403, { erreur: 'Origine refusée' });
    if (req.headers['x-analyse'] !== '1') return repondre(403, { erreur: 'Requête refusée' });
    let corps;
    try { corps = await lireCorps(req); } catch { return repondre(400, { erreur: 'Requête illisible' }); }

    if (chemin === '/api/lancer') {
      if (enfant) return repondre(409, { erreur: 'Une analyse tourne déjà.' });
      if (!claude && !commande) return repondre(500, { erreur: 'Claude Code est introuvable sur ce PC.' });
      let lancement;
      try { lancement = messagesLancement(await readFile(join(dossier, 'lancement.md'), 'utf8')); } catch { return repondre(500, { erreur: 'lancement.md introuvable dans mon-analyse.' }); }
      const msg = corps.mode === 'reprise' ? lancement.reprise : lancement.nouvelle;
      if (!msg) return repondre(500, { erreur: 'Message de lancement introuvable dans lancement.md.' });
      lancer(msg + CONSIGNE_SANS_ECRAN, false);
      return repondre(200, { ok: true });
    }
    if (chemin === '/api/continuer') {
      if (enfant) return repondre(409, { erreur: 'Une analyse tourne déjà.' });
      if (!etat.sessionId) return repondre(409, { erreur: 'Aucune analyse à continuer. Lance une nouvelle analyse ou reprends.' });
      const texte = String(corps.message ?? '').trim().slice(0, 4000) || 'D’accord, continue.';
      lancer(texte + CONSIGNE_SANS_ECRAN, true);
      return repondre(200, { ok: true });
    }
    if (chemin === '/api/arreter') { arreter(); return repondre(200, { ok: true }); }
    return repondre(404, { erreur: 'Inconnu' });
  }

  async function fichier(res, chemin) {
    const rel = normalize(decodeURIComponent(chemin === '/' ? '/analyse.html' : chemin)).replace(/^[\\/]+/, '');
    const complet = resolve(RACINE, rel);
    if (!complet.startsWith(RACINE + sep) || rel.split(/[\\/]/).some(p => p.startsWith('.'))) { res.writeHead(404); return res.end(); }
    try {
      const b = await readFile(complet);
      res.writeHead(200, { 'content-type': TYPES[extname(complet)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(b);
    } catch { res.writeHead(404); res.end('Introuvable'); }
  }

  const serveur = createServer(async (req, res) => {
    try {
      // Refuse les noms d'hôte étrangers (protection contre le « DNS rebinding »).
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403); return res.end(); }
      const chemin = new URL(req.url, 'http://127.0.0.1').pathname;
      if (chemin.startsWith('/api/')) return await api(req, res, chemin);
      return await fichier(res, chemin);
    } catch (e) {
      res.writeHead(500); res.end(String(e.message));
    }
  });
  return { serveur, charger, etat: () => etat, arreter };
}

// Ligne d'activité lisible pour un appel d'outil.
function decrireOutil(c) {
  const i = c.input ?? {};
  switch (c.name) {
    case 'WebSearch': return `Recherche : ${i.query ?? ''}`;
    case 'WebFetch': return `Lecture : ${i.url ?? ''}`;
    case 'Agent': case 'Task': return `Agent « ${i.subagent_type ?? i.description ?? ''} » : ${String(i.prompt ?? '').slice(0, 80)}`;
    case 'Write': case 'Edit': return `Écrit : ${String(i.file_path ?? '').split(/[\\/]/).pop()}`;
    case 'Read': return `Lit : ${String(i.file_path ?? '').split(/[\\/]/).pop()}`;
    default: return c.name;
  }
}

const lanceDirectement = process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (lanceDirectement) {
  const o = args(process.argv.slice(2));
  const claude = o.claude || trouverClaude();
  await mkdir(DONNEES, { recursive: true });
  // Essai sans Claude : ANALYSE_FAUX_CLAUDE=chemin/vers/faux.mjs remplace Claude Code par un script Node.
  const faux = process.env.ANALYSE_FAUX_CLAUDE;
  const appli = creerAppli({ dossier: o.dossier, claude, commande: faux ? { exe: process.execPath, args: [faux] } : null });
  await appli.charger();
  appli.serveur.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.log('L’appli est déjà ouverte : ouverture de la page.');
      if (o.navigateur) ouvrir(`http://127.0.0.1:${o.port}/analyse.html`);
      setTimeout(() => process.exit(0), 500);
    } else { console.error(e.message); process.exit(1); }
  });
  appli.serveur.listen(o.port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${o.port}/analyse.html`;
    console.log(`Appli Analyse ouverte : ${url}`);
    console.log(claude ? `Claude Code : ${claude}` : 'ATTENTION : Claude Code introuvable.');
    console.log('Garde cette fenêtre ouverte pendant l’analyse. Pour quitter : ferme-la.');
    if (o.navigateur) ouvrir(url);
  });
  const quitter = () => { appli.arreter(); process.exit(0); };
  process.on('SIGINT', quitter);
  process.on('SIGTERM', quitter);
}

function ouvrir(url) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch { /* l'adresse est affichée dans la fenêtre */ }
}
