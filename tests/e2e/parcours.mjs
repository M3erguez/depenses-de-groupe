/**
 * Parcours de bout en bout « Groupes et accès » contre les émulateurs Firebase.
 *
 *   npm run test:e2e
 *
 * (démarre les émulateurs Firestore + Auth, puis ce script lance `vite` avec
 * VITE_USE_EMULATORS=1). Chaque contexte de navigateur = un téléphone.
 * Nécessite Playwright (non inclus dans les dépendances) : `npm i -g playwright`
 * puis `npx playwright install chromium`.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let chromium;
let devices;
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  console.error('Playwright introuvable : npm i -g playwright && npx playwright install chromium');
  process.exit(1);
}

const PORT = 5179;
const BASE = `http://127.0.0.1:${PORT}/depenses-de-groupe/`;
const PROJET = 'demo-depenses-de-groupe';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJET}/databases/(default)/documents`;
const CAPTURES = process.env.CAPTURES ?? 'tests/e2e/captures';
mkdirSync(CAPTURES, { recursive: true });

/** Lecture/écriture administrateur dans l'émulateur (contourne les règles). */
async function adminFs(chemin, init = {}) {
  const r = await fetch(`${FS}/${chemin}`, {
    ...init,
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

function demarrerVite() {
  const vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { env: { ...process.env, VITE_USE_EMULATORS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('vite ne démarre pas')), 60000);
    vite.stdout.on('data', (d) => {
      if (String(d).includes('Local')) {
        clearTimeout(t);
        resolve(vite);
      }
    });
    vite.stderr.on('data', (d) => process.stderr.write(d));
    vite.on('exit', (c) => reject(new Error(`vite arrêté (${c})`)));
  });
}

let etape = 0;
async function verifier(nom, f) {
  etape++;
  process.stdout.write(`${etape}. ${nom} … `);
  await f();
  console.log('ok');
}

const vite = await demarrerVite();
const navigateur = await chromium.launch();
let code = 0;
try {
  const nouveauTelephone = async (options = {}) => {
    const ctx = await navigateur.newContext({ locale: 'fr-FR', viewport: { width: 390, height: 844 }, ...options });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[erreur page]', e.message));
    return { ctx, page };
  };

  // ---------------------------------------------------------------- téléphone A : création
  const A = await nouveauTelephone();
  let lien = '';
  let g = '';
  await verifier('A crée le groupe « Vacances » (Alice, code 1234)', async () => {
    await A.page.goto(BASE);
    await A.page.getByRole('heading', { name: 'Mes groupes' }).waitFor();
    await A.page.getByText('Aucun groupe pour l’instant.').waitFor();
    await A.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await A.page.getByLabel('Nom du séjour').fill('Vacances');
    await A.page.getByLabel('Votre nom').fill('Alice');
    await A.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1234');
    await A.page.getByLabel('Confirmez le code').fill('1234');
    await A.page.screenshot({ path: `${CAPTURES}/1-creation.png` });
    await A.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await A.page.getByRole('heading', { name: 'Vacances' }).waitFor();
    lien = await A.page.getByTestId('lien').inputValue();
    const affiche = await A.page.getByTestId('code').textContent();
    assert.match(affiche, /^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
    assert.equal(lien, `${BASE}#/rejoindre/${affiche.replace('-', '')}`);
    g = new URL(A.page.url()).hash.split('/')[2];
    await A.page.screenshot({ path: `${CAPTURES}/2-inviter.png` });
  });
  const codeInvitation = lien.split('/rejoindre/')[1];

  await verifier('A : « Partager le lien » copie le lien (sans navigator.share)', async () => {
    await A.page.getByRole('button', { name: 'Partager le lien' }).click();
    await A.page.getByText('Lien copié').waitFor();
    assert.equal(await A.page.evaluate(() => navigator.clipboard.readText()), lien);
  });

  // ---------------------------------------------------------------- téléphone B : rejoindre + nouveau nom
  const B = await nouveauTelephone();
  await verifier('B ouvre le lien, voit Alice et choisit « Je ne suis pas dans la liste »', async () => {
    await B.page.goto(lien);
    await B.page.getByText('Qui êtes-vous ?').waitFor();
    await B.page.getByRole('radio', { name: 'Alice' }).waitFor();
    await B.page.getByRole('radio', { name: 'Je ne suis pas dans la liste' }).click();
    await B.page.getByLabel('Votre nom').fill('Bruno');
    await B.page.getByLabel('Choisissez votre code à 4 chiffres').fill('5678');
    await B.page.getByLabel('Confirmez le code').fill('5678');
    await B.page.screenshot({ path: `${CAPTURES}/3-choisir-nom.png` });
    await B.page.getByRole('button', { name: 'Valider' }).click();
    await B.page.getByRole('heading', { name: 'Vacances' }).waitFor();
    await B.page.getByText('Bruno (moi)').waitFor();
    await B.page.getByText('Alice').waitFor();
    await B.page.screenshot({ path: `${CAPTURES}/4-groupe-B.png` });
  });

  await verifier('A voit Bruno apparaître en temps réel', async () => {
    await A.page.getByText('Bruno').waitFor();
  });

  // ---------------------------------------------------------------- étape 3 : membres
  const ajd = new Date();
  const jourMois = `${String(ajd.getDate()).padStart(2, '0')}/${String(ajd.getMonth() + 1).padStart(2, '0')}`;
  const carte = (page, nom) => page.getByRole('list', { name: 'Membres', exact: true }).getByRole('listitem').filter({ hasText: nom });

  await verifier('A ouvre « Membres » : parts, présence, « a un téléphone »', async () => {
    await A.page.getByRole('link', { name: 'Gérer les membres' }).click();
    await A.page.getByRole('tab', { name: 'Membres' }).waitFor();
    const alice = carte(A.page, 'Alice');
    await alice.getByText(`présent depuis le ${jourMois}`).waitFor();
    await alice.getByText('1 part', { exact: true }).waitFor();
    await alice.getByText('a un téléphone').waitFor();
    await carte(A.page, 'Bruno').getByText('a un téléphone').waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/11-membres.png` });
  });

  await verifier('A ajoute Chloé (0.5 part, sans téléphone) ; B la voit en temps réel', async () => {
    await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
    await A.page.getByLabel('Nom', { exact: true }).fill('Chloé');
    await A.page.getByLabel('Part par défaut').fill('0.5');
    assert.equal(await A.page.getByLabel('Date d’arrivée').inputValue(), `${ajd.getFullYear()}-${String(ajd.getMonth() + 1).padStart(2, '0')}-${String(ajd.getDate()).padStart(2, '0')}`);
    await A.page.screenshot({ path: `${CAPTURES}/12-ajout-membre.png` });
    await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
    const chloe = carte(A.page, 'Chloé');
    await chloe.getByText('0,5 part').waitFor();
    await chloe.getByText(`présent depuis le ${jourMois}`).waitFor();
    await chloe.getByText('sans téléphone').waitFor();
    await B.page.getByText('Chloé').waitFor();
  });

  await verifier('A crée la famille « Martin » (Alice référente, avec Chloé)', async () => {
    await A.page.getByRole('tab', { name: 'Familles' }).click();
    await A.page.getByRole('button', { name: 'Créer une famille' }).click();
    await A.page.getByLabel('Nom de la famille').fill('Martin');
    await A.page.getByRole('checkbox', { name: 'Alice' }).check();
    await A.page.getByRole('checkbox', { name: 'Chloé' }).check();
    assert.equal(await A.page.getByLabel('Référent').inputValue().then((v) => v.length > 0), true);
    await A.page.screenshot({ path: `${CAPTURES}/13-famille.png` });
    await A.page.getByRole('button', { name: 'Créer la famille' }).click();
    const fam = A.page.getByRole('list', { name: 'Familles' }).getByRole('listitem').filter({ hasText: 'Martin' });
    await fam.getByText('Alice, Chloé').waitFor();
    await fam.getByText('Référent : Alice').waitFor();
    await A.page.getByRole('tab', { name: 'Membres' }).click();
    await carte(A.page, 'Chloé').getByText('Famille Martin').waitFor();
  });

  await verifier('A marque Chloé comme partie', async () => {
    await carte(A.page, 'Chloé').click();
    await A.page.getByRole('button', { name: 'Marquer comme parti' }).click();
    await carte(A.page, 'Chloé').getByText(`parti le ${jourMois}`).waitFor();
  });

  await verifier('A réactive Chloé (nouvelle période)', async () => {
    await carte(A.page, 'Chloé').click();
    await A.page.getByRole('button', { name: 'Réactiver' }).click();
    await carte(A.page, 'Chloé').getByText('présent depuis le').waitFor();
  });

  await verifier('B (non organisateur) ne voit pas « Retirer ce membre »', async () => {
    await B.page.getByRole('link', { name: 'Gérer les membres' }).click();
    await carte(B.page, 'Chloé').click();
    await B.page.getByRole('button', { name: 'Enregistrer' }).waitFor();
    assert.equal(await B.page.getByRole('button', { name: 'Retirer ce membre' }).count(), 0);
    await B.page.getByRole('button', { name: 'Annuler' }).click();
  });

  await verifier('hors ligne : A ajoute Dina sans attendre le serveur, elle est envoyée au retour du réseau', async () => {
    await A.ctx.setOffline(true);
    await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
    await A.page.getByLabel('Nom', { exact: true }).fill('Dina');
    await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await carte(A.page, 'Dina').waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/14-membre-hors-ligne.png` });
    await A.ctx.setOffline(false);
    const t0 = Date.now();
    for (;;) {
      const liste = await adminFs(`groups/${g}/members`);
      if (liste.documents.some((d) => d.fields.name.stringValue === 'Dina')) break;
      assert.ok(Date.now() - t0 < 30000, 'Dina jamais synchronisée');
      await new Promise((r) => setTimeout(r, 500));
    }
  });

  await verifier('A (organisateur) retire Chloé : elle passe dans « Membres retirés » (grisée)', async () => {
    await carte(A.page, 'Chloé').click();
    await A.page.getByRole('button', { name: 'Retirer ce membre' }).click();
    await A.page.getByRole('button', { name: 'Confirmer le retrait' }).click();
    await A.page.getByText('Membres retirés (1)').click();
    await A.page.getByRole('list', { name: 'Membres retirés' }).getByText('Chloé').waitFor();
    assert.equal(await carte(A.page, 'Chloé').count(), 0);
    await A.page.screenshot({ path: `${CAPTURES}/15-membres-retires.png` });
  });

  // ---------------------------------------------------------------- téléphone C : 2e téléphone d'Alice
  const C = await nouveauTelephone();
  await verifier('C (2e téléphone d’Alice) : code incorrect refusé puis code correct accepté', async () => {
    await C.page.goto(BASE);
    await C.page.getByRole('link', { name: 'Rejoindre un groupe' }).click();
    await C.page.getByLabel('Code d’invitation').fill(codeInvitation.slice(0, 5).toLowerCase() + ' ' + codeInvitation.slice(5));
    await C.page.getByRole('button', { name: 'Rejoindre', exact: true }).click();
    await C.page.getByRole('radio', { name: 'Alice' }).click();
    await C.page.getByLabel('Votre code à 4 chiffres').fill('0000');
    await C.page.getByRole('button', { name: 'Valider' }).click();
    await C.page.getByText('Code incorrect').waitFor();
    await C.page.screenshot({ path: `${CAPTURES}/5-code-incorrect.png` });
    await C.page.getByLabel('Votre code à 4 chiffres').fill('1234');
    await C.page.getByRole('button', { name: 'Valider' }).click();
    await C.page.getByText('Alice (moi)').waitFor();
  });

  await verifier('C : le code n’est plus demandé (rechargement, lien rouvert, « Mes groupes »)', async () => {
    await C.page.reload();
    await C.page.getByText('Alice (moi)').waitFor();
    await C.page.goto(lien);
    await C.page.getByText('Alice (moi)').waitFor();
    await C.page.goto(BASE);
    await C.page.getByRole('link', { name: 'Vacances' }).click();
    await C.page.getByText('Alice (moi)').waitFor();
    const dev = await adminFs(`groups/${g}/devices`);
    for (const d of dev.documents) assert.equal(d.fields.pinHash.nullValue, null, 'pinHash vidé');
  });

  // ---------------------------------------------------------------- iPhone dans Safari : aucun rattachement
  const iphone = devices['iPhone 13'];
  const D = await nouveauTelephone({ userAgent: iphone.userAgent, viewport: iphone.viewport, isMobile: true, hasTouch: true });
  await verifier('iPhone hors app installée : instructions + code, aucun rattachement', async () => {
    await D.page.goto(lien);
    await D.page.getByText('Ajoutez d’abord l’app à l’écran d’accueil').waitFor();
    const affiche = await D.page.getByTestId('code-iphone').textContent();
    assert.equal(affiche, `${codeInvitation.slice(0, 5)}-${codeInvitation.slice(5)}`);
    await D.page.getByRole('button', { name: 'Copier le code' }).click();
    await D.page.screenshot({ path: `${CAPTURES}/6-iphone-safari.png` });
    await D.page.waitForTimeout(1500);
    const dev = await adminFs(`groups/${g}/devices`);
    assert.equal(dev.documents.length, 3, 'seuls A, B et C sont inscrits');
    await D.page.goto(BASE);
    await D.page.getByText('Ajoutez d’abord l’app à l’écran d’accueil').waitFor();
    assert.equal(await D.page.getByRole('link', { name: 'Créer un groupe' }).count(), 0);
  });

  const E = await nouveauTelephone({ userAgent: iphone.userAgent, viewport: iphone.viewport, isMobile: true, hasTouch: true });
  await E.ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  await verifier('iPhone app installée : « Rejoindre un groupe » → saisie du code → choix du nom', async () => {
    await E.page.goto(BASE);
    await E.page.getByRole('link', { name: 'Rejoindre un groupe' }).click();
    await E.page.getByLabel('Code d’invitation').fill(`${codeInvitation.slice(0, 5)}-${codeInvitation.slice(5)}`);
    await E.page.getByRole('button', { name: 'Rejoindre', exact: true }).click();
    await E.page.getByText('Qui êtes-vous ?').waitFor();
    await E.page.getByRole('radio', { name: 'Bruno' }).waitFor();
    await E.page.screenshot({ path: `${CAPTURES}/7-iphone-installe.png` });
  });

  // ---------------------------------------------------------------- erreurs
  const F = await nouveauTelephone();
  await verifier('code d’invitation inconnu', async () => {
    await F.page.goto(`${BASE}#/rejoindre/ABCDEFGHJK`);
    await F.page.getByText('Code d’invitation inconnu').waitFor();
  });

  await verifier('hors ligne : « Connexion Internet nécessaire pour rejoindre un groupe »', async () => {
    await F.page.goto(BASE);
    await F.page.getByRole('heading', { name: 'Mes groupes' }).waitFor();
    await F.ctx.setOffline(true);
    await F.page.evaluate((c) => (location.hash = `#/rejoindre/${c}`), codeInvitation);
    await F.page.getByText('Connexion Internet nécessaire pour rejoindre un groupe').waitFor();
    await F.page.screenshot({ path: `${CAPTURES}/8-hors-ligne.png` });
    await F.ctx.setOffline(false);
  });

  await verifier('lien désactivé : « Lien d’invitation désactivé »', async () => {
    await adminFs(`invites/${codeInvitation}?updateMask.fieldPaths=active`, {
      method: 'PATCH',
      body: JSON.stringify({ fields: { active: { booleanValue: false } } }),
    });
    const G = await nouveauTelephone();
    await G.page.goto(lien);
    await G.page.getByText('Lien d’invitation désactivé').waitFor();
    await G.page.screenshot({ path: `${CAPTURES}/9-desactive.png` });
  });

  await verifier('B : « Mes groupes » liste « Vacances »', async () => {
    await B.page.goto(BASE);
    await B.page.getByRole('link', { name: 'Vacances' }).waitFor();
    await B.page.screenshot({ path: `${CAPTURES}/10-mes-groupes.png` });
  });

  console.log('\nParcours de bout en bout : tout est passé.');
} catch (e) {
  console.error('\nÉCHEC :', e);
  code = 1;
} finally {
  await navigateur.close();
  vite.kill();
  await new Promise((r) => (vite.exitCode !== null ? r() : vite.once('exit', r)));
}
process.exit(code);
