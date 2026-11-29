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

/** Onglet « Membres » de la barre du bas. */
const ouvrirMembres = (page) => page.getByRole('link', { name: 'Membres', exact: true }).click();
const normaliser = (t) => t.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();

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
  let g4 = '';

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
    await B.page.getByText('Aucune dépense pour l’instant.').waitFor();
    await ouvrirMembres(B.page);
    await B.page.getByText('Bruno (moi)').waitFor();
    await B.page.getByText('Alice').waitFor();
    await B.page.screenshot({ path: `${CAPTURES}/4-groupe-B.png` });
  });

  await verifier('A voit Bruno apparaître en temps réel', async () => {
    await ouvrirMembres(A.page);
    await A.page.getByText('Bruno').waitFor();
  });

  // ---------------------------------------------------------------- étape 3 : membres
  const ajd = new Date();
  const jourMois = `${String(ajd.getDate()).padStart(2, '0')}/${String(ajd.getMonth() + 1).padStart(2, '0')}`;
  const carte = (page, nom) => page.getByRole('list', { name: 'Membres', exact: true }).getByRole('listitem').filter({ hasText: nom });

  await verifier('A ouvre « Membres » : parts, présence, « a un téléphone »', async () => {
    await ouvrirMembres(A.page);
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
    await ouvrirMembres(B.page);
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


  // ---------------------------------------------------------------- étape 4 : dépenses et soldes (cas B4)
  const ligneDepense = (page, texte) => page.getByTestId('depense').filter({ hasText: texte });
  const euros = (page, id) => page.getByTestId(id);

  await verifier('A crée le groupe « Cas B4 » avec Bruno, Chloé (1 part) et Emma (0,5 part)', async () => {
    await A.page.goto(BASE);
    await A.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await A.page.getByLabel('Nom du séjour').fill('Cas B4');
    await A.page.getByLabel('Votre nom').fill('Alice');
    await A.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1234');
    await A.page.getByLabel('Confirmez le code').fill('1234');
    await A.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await A.page.getByRole('heading', { name: 'Cas B4' }).waitFor();
    g4 = new URL(A.page.url()).hash.split('/')[2];
    await ouvrirMembres(A.page);
    for (const [nom, part] of [['Bruno', '1'], ['Emma', '0,5'], ['Chloé', '1']]) {
      await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
      await A.page.getByLabel('Nom', { exact: true }).fill(nom);
      await A.page.getByLabel('Part par défaut').fill(part);
      await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
      await carte(A.page, nom).waitFor();
    }
  });

  await verifier('A crée la famille Martin = Alice, Bruno, Emma (Alice référente)', async () => {
    await A.page.getByRole('tab', { name: 'Familles' }).click();
    await A.page.getByRole('button', { name: 'Créer une famille' }).click();
    await A.page.getByLabel('Nom de la famille').fill('Martin');
    for (const nom of ['Alice', 'Bruno', 'Emma']) await A.page.getByRole('checkbox', { name: nom }).check();
    await A.page.getByRole('button', { name: 'Créer la famille' }).click();
    await A.page.getByRole('list', { name: 'Familles' }).getByText('Référent : Alice').waitFor();
  });

  await verifier('onglets du bas : Dépenses, Soldes, Membres ; dépenses vides', async () => {
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await A.page.getByText('Aucune dépense pour l’instant.').waitFor();
    assert.equal(normaliser(await euros(A.page, 'total-montant').textContent()), '0,00 €');
    await A.page.getByRole('link', { name: 'Soldes', exact: true }).click();
    await A.page.getByText('Tout le monde est à jour.').waitFor();
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  });

  await verifier('formulaire : date du jour, payeur = moi, tous cochés, aperçu en direct, contrôle des payeurs', async () => {
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    const f = A.page;
    const aujourd = `${ajd.getFullYear()}-${String(ajd.getMonth() + 1).padStart(2, '0')}-${String(ajd.getDate()).padStart(2, '0')}`;
    assert.equal(await f.getByLabel('Date', { exact: true }).inputValue(), aujourd);
    assert.equal(await f.getByLabel('Payeur 1').inputValue().then((v) => v.length > 0), true);
    assert.equal(await f.getByLabel('Payeur 1').evaluate((s) => s.selectedOptions[0].textContent), 'Alice');
    for (const nom of ['Alice', 'Bruno', 'Chloé', 'Emma']) assert.equal(await f.getByRole('checkbox', { name: nom }).isChecked(), true);
    assert.equal(await f.getByLabel('Part de Emma').inputValue(), '0,5');
    await f.getByLabel('Montant (€)').fill('250');
    assert.equal(normaliser(await f.getByTestId('apercu-Emma').textContent()), '35,71 €');
    // Payeurs multiples : somme contrôlée, puis « Répartir également ».
    await f.getByRole('button', { name: '+ Ajouter un payeur' }).click();
    await f.getByLabel('Montant payé par Alice').fill('100');
    await f.getByLabel('Montant payé par Bruno').fill('100');
    await f.getByRole('button', { name: 'Enregistrer' }).click();
    await f.getByText(/il manque 50,00/).first().waitFor();
    await f.getByRole('button', { name: 'Répartir également' }).click();
    assert.equal(await f.getByLabel('Montant payé par Alice').inputValue(), '125,00');
    assert.equal(await f.getByLabel('Montant payé par Bruno').inputValue(), '125,00');
    await f.screenshot({ path: `${CAPTURES}/16-formulaire-depense.png`, fullPage: true });
    await f.getByRole('button', { name: 'Annuler' }).click();
    await f.getByText('Aucune dépense pour l’instant.').waitFor();
  });

  await verifier('Alice enregistre 250 € « Courses » pour tous', async () => {
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('250,00');
    await A.page.getByLabel('Libellé (facultatif)').fill('Courses');
    await A.page.getByLabel('Catégorie (facultatif)').selectOption({ label: '🛒 Courses' });
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const l = ligneDepense(A.page, 'Courses');
    await l.waitFor();
    assert.match(normaliser(await l.innerText()), /Courses 250,00 € payé par Alice · pour 4 personnes/);
    assert.equal(normaliser(await euros(A.page, 'total-montant').textContent()), '250,00 €');
    // Les catégories par défaut ont été écrites dans le groupe.
    const grp = await adminFs(`groups/${g4}`);
    assert.equal(grp.fields.categories.arrayValue.values.length, 6);
    await A.page.screenshot({ path: `${CAPTURES}/17-liste-depenses.png` });
  });

  await verifier('une dépense pour une seule personne, modifiée puis supprimée (suppression douce)', async () => {
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('9,99');
    await A.page.getByRole('button', { name: 'Personne', exact: true }).click();
    await A.page.getByRole('checkbox', { name: 'Chloé' }).check();
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const l = ligneDepense(A.page, '9,99');
    assert.match(normaliser(await l.innerText()), /Dépense 9,99 € payé par Alice · pour 1 personne/);
    await l.click();
    await A.page.getByLabel('Libellé (facultatif)').fill('Glace');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Glace').click();
    await A.page.getByRole('button', { name: 'Supprimer cette dépense' }).click();
    await A.page.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await ligneDepense(A.page, 'Courses').waitFor();
    assert.equal(await A.page.getByTestId('depense').filter({ hasText: 'Glace' }).count(), 0);
    assert.equal(normaliser(await euros(A.page, 'total-montant').textContent()), '250,00 €');
    const ops = await adminFs(`groups/${g4}/operations`);
    const supprimee = ops.documents.find((d) => d.fields.label.stringValue === 'Glace');
    assert.equal(supprimee.fields.deleted.booleanValue, true);
    assert.equal(supprimee.fields.rev.integerValue, '3');
  });

  await verifier('hors ligne : Chloé paie 40 € pour tous ; les soldes se recalculent sans réseau', async () => {
    await A.ctx.setOffline(true);
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('40');
    await A.page.getByLabel('Libellé (facultatif)').fill('Restaurant');
    await A.page.getByLabel('Payeur 1').selectOption({ label: 'Chloé' });
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const l = ligneDepense(A.page, 'Restaurant');
    await l.waitFor();
    assert.match(normaliser(await l.innerText()), /Restaurant 40,00 € payé par Chloé · pour 4 personnes/);
    assert.equal(normaliser(await euros(A.page, 'total-montant').textContent()), '290,00 €');
    await A.page.getByRole('link', { name: 'Soldes', exact: true }).click();
    await A.page.getByTestId('virement').waitFor();
    const v = A.page.getByTestId('virement');
    assert.equal(await v.count(), 1, 'un seul virement');
    assert.equal(normaliser(await v.locator('.virement-texte').textContent()), 'Chloé → Alice 42,86 €');
    await A.page.screenshot({ path: `${CAPTURES}/18-soldes-hors-ligne.png`, fullPage: true });
  });

  await verifier('soldes : famille Martin +42,86 € (détail repliable), Chloé doit 42,86 €', async () => {
    const fam = A.page.getByTestId('solde-famille');
    assert.match(normaliser(await fam.locator('summary').innerText()), /Famille Martin doit recevoir 42,86 €/);
    assert.equal(await fam.locator('summary .recevoir').count(), 1);
    assert.equal(await fam.getByText('Emma').isVisible(), false, 'détail replié');
    await fam.locator('summary').click();
    await fam.getByText('Emma').waitFor();
    const chloe = A.page.getByTestId('solde-membre').filter({ hasText: 'Chloé' });
    assert.match(normaliser(await chloe.innerText()), /Chloé doit 42,86 €/);
    assert.equal(await chloe.locator('.devoir').count(), 1);
    await A.page.screenshot({ path: `${CAPTURES}/19-soldes.png`, fullPage: true });
  });

  await verifier('retour du réseau : les deux dépenses arrivent sur le serveur', async () => {
    await A.ctx.setOffline(false);
    const t0 = Date.now();
    for (;;) {
      const ops = (await adminFs(`groups/${g4}/operations`)).documents ?? [];
      if (ops.some((d) => d.fields.label.stringValue === 'Restaurant')) {
        const vivantes = ops.filter((d) => d.fields.deleted.booleanValue === false);
        assert.equal(vivantes.length, 2);
        const total = vivantes.reduce((n, d) => n + Number(d.fields.amountCents.integerValue), 0);
        assert.equal(total, 29000);
        break;
      }
      assert.ok(Date.now() - t0 < 30000, 'dépense hors ligne jamais synchronisée');
      await new Promise((r) => setTimeout(r, 500));
    }
    const hist = (await adminFs(`groups/${g4}/history`)).documents.filter((d) => d.fields.coll.stringValue === 'operations');
    assert.ok(hist.length >= 4, 'historique des opérations');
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
    await ouvrirMembres(C.page);
    await C.page.getByText('Alice (moi)').waitFor();
  });

  await verifier('C : le code n’est plus demandé (rechargement, lien rouvert, « Mes groupes »)', async () => {
    await C.page.reload();
    await ouvrirMembres(C.page);
    await C.page.getByText('Alice (moi)').waitFor();
    await C.page.goto(lien);
    await ouvrirMembres(C.page);
    await C.page.getByText('Alice (moi)').waitFor();
    await C.page.goto(BASE);
    await C.page.getByRole('link', { name: 'Vacances' }).click();
    await ouvrirMembres(C.page);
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
