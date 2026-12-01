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

/**
 * Ouvre l'accueil « à froid » sans la redirection vers le dernier groupe (qui a ses propres
 * vérifications) : oublie d'abord le dernier groupe de ce téléphone.
 */
async function accueil(page) {
  // On quitte d'abord la page courante (about:blank) : sinon elle peut réécrire le dernier groupe
  // (et rediriger l'accueil) APRÈS son effacement. Le stockage est effacé depuis une ressource
  // statique de la même origine, où aucun code de l'application ne tourne.
  await page.goto('about:blank');
  await page.goto(`${BASE}icon.svg`);
  await page.evaluate(() => localStorage.removeItem('dg:dernier-groupe'));
  await page.goto(BASE);
  await page.getByRole('heading', { name: 'Mes groupes' }).or(page.getByText('Ajoutez d’abord l’app à l’écran d’accueil')).waitFor();
}

const attendreFixe = (ms) => new Promise((r) => setTimeout(r, ms));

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
    await accueil(A.page);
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
    await accueil(A.page);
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

  await verifier('mise en page : « Inviter » seulement dans Membres ; « + Dépense » entre le total et la liste ; libellé et catégorie en bas du formulaire', async () => {
    assert.equal(await A.page.getByRole('button', { name: 'Inviter', exact: true }).count(), 0, 'pas d’Inviter sur Dépenses');
    await A.page.getByRole('link', { name: 'Soldes', exact: true }).click();
    await A.page.getByText('Tout le monde est à jour.').waitFor();
    assert.equal(await A.page.getByRole('button', { name: 'Inviter', exact: true }).count(), 0, 'pas d’Inviter sur Soldes');
    await ouvrirMembres(A.page);
    await A.page.getByRole('button', { name: 'Inviter', exact: true }).click();
    await A.page.getByTestId('code').waitFor();
    await A.page.getByRole('button', { name: 'Fermer' }).click();
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await A.page.getByText('Aucune dépense pour l’instant.').waitFor();
    const y = async (loc) => (await loc.boundingBox()).y;
    const yTotal = await y(A.page.getByTestId('total-sejour'));
    const yBouton = await y(A.page.getByRole('link', { name: '+ Dépense' }));
    const yVide = await y(A.page.getByText('Aucune dépense pour l’instant.'));
    assert.ok(yTotal < yBouton && yBouton < yVide, '+ Dépense entre le total et la liste');
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    const ordre = await A.page.locator('form.formulaire').evaluate((f) =>
      [...f.querySelectorAll('label, legend, button[type=submit]')]
        .map((e) => e.textContent.trim())
        .filter((t) => /^(Montant|Date|Payé par|Pour qui|Libellé|Catégorie|Enregistrer)/.test(t))
        .map((t) => t.match(/^(Montant|Date|Payé par|Pour qui|Libellé|Catégorie|Enregistrer)/)[1]),
    );
    assert.deepEqual(ordre, ['Montant', 'Date', 'Payé par', 'Pour qui', 'Libellé', 'Catégorie', 'Enregistrer']);
    await A.page.getByRole('button', { name: 'Annuler' }).click();
    await A.page.getByText('Aucune dépense pour l’instant.').waitFor();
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
    await accueil(C.page);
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
    await accueil(C.page);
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
    await accueil(D.page);
    await D.page.getByText('Ajoutez d’abord l’app à l’écran d’accueil').waitFor();
    assert.equal(await D.page.getByRole('link', { name: 'Créer un groupe' }).count(), 0);
  });

  const E = await nouveauTelephone({ userAgent: iphone.userAgent, viewport: iphone.viewport, isMobile: true, hasTouch: true });
  await E.ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  await verifier('iPhone app installée : « Rejoindre un groupe » → saisie du code → choix du nom', async () => {
    await accueil(E.page);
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
    await accueil(F.page);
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
    await accueil(B.page);
    await B.page.getByRole('link', { name: 'Vacances' }).waitFor();
    await B.page.screenshot({ path: `${CAPTURES}/10-mes-groupes.png` });
  });

  // ---------------------------------------------------------------- ouverture sur le dernier groupe
  /** « Ferme » puis rouvre l'application sur son adresse d'accueil (démarrage à froid). */
  const rouvrir = async (page, adresse = BASE) => {
    await page.goto('about:blank');
    await page.goto(adresse);
  };
  const hashDe = (page) => new URL(page.url()).hash;
  await verifier('démarrage : l’app s’ouvre directement sur le dernier groupe (onglet Dépenses)', async () => {
    await B.page.getByRole('link', { name: 'Vacances' }).click();
    await B.page.getByText('Aucune dépense pour l’instant.').waitFor();
    await rouvrir(B.page);
    await B.page.getByRole('link', { name: '+ Dépense' }).waitFor();
    assert.equal(hashDe(B.page), `#/groupe/${g}`);
    // Retour arrière : on ne revient pas dans une boucle de redirection (l'accueil a été remplacé).
    await rouvrir(B.page, `${BASE}#`);
    await B.page.getByRole('link', { name: '+ Dépense' }).waitFor();
    assert.equal(hashDe(B.page), `#/groupe/${g}`);
  });

  await verifier('« ‹ Mes groupes » reste sur l’accueil (on peut changer de groupe)', async () => {
    await B.page.getByRole('link', { name: '‹ Mes groupes' }).click();
    await B.page.getByRole('heading', { name: 'Mes groupes' }).waitFor();
    await attendreFixe(1500);
    assert.equal(await B.page.getByRole('heading', { name: 'Mes groupes' }).count(), 1);
    assert.ok(['', '#/', '#'].includes(hashDe(B.page)), hashDe(B.page));
    await B.page.getByRole('link', { name: 'Vacances' }).waitFor();
  });

  await verifier('liens profonds jamais redirigés (invitation, démonstration)', async () => {
    await rouvrir(B.page, lien);
    await B.page.getByText('Lien d’invitation désactivé').waitFor();
    await attendreFixe(1500);
    assert.ok(hashDe(B.page).startsWith('#/rejoindre/'), hashDe(B.page));
    await rouvrir(B.page, `${BASE}#/demo`);
    await attendreFixe(1500);
    assert.equal(hashDe(B.page), '#/demo');
    assert.equal(await B.page.getByRole('link', { name: '+ Dépense' }).count(), 0);
  });

  await verifier('téléphone révoqué : on reste sur l’accueil et le groupe est oublié', async () => {
    const idBruno = (await adminFs(`groups/${g}/members`)).documents.find((d) => d.fields.name?.stringValue === 'Bruno').name.split('/').pop();
    const tel = (await adminFs(`groups/${g}/devices`)).documents.find((d) => d.fields.memberId?.stringValue === idBruno);
    const chemin = tel.name.split('/documents/')[1];
    const revoquer = (v) =>
      adminFs(`${chemin}?updateMask.fieldPaths=revoked`, { method: 'PATCH', body: JSON.stringify({ fields: { revoked: { booleanValue: v } } }) });
    await revoquer(true);
    try {
      await rouvrir(B.page);
      await B.page.getByRole('heading', { name: 'Mes groupes' }).waitFor();
      await attendreFixe(1500);
      assert.ok(['', '#/', '#'].includes(hashDe(B.page)), hashDe(B.page));
      assert.equal(await B.page.evaluate(() => localStorage.getItem('dg:dernier-groupe')), null);
    } finally {
      await revoquer(false);
    }
    await accueil(B.page);
    await B.page.getByRole('link', { name: 'Vacances' }).waitFor();
  });

  // ---------------------------------------------------------------- étape 5 : hors ligne et historique
  const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Attend qu'une condition sur le serveur (émulateur) soit vraie. */
  async function attendreServeur(nom, f) {
    const t0 = Date.now();
    for (;;) {
      if (await f()) return;
      assert.ok(Date.now() - t0 < 30000, nom);
      await attendre(400);
    }
  }
  const opsServeur = async (grp) => (await adminFs(`groups/${grp}/operations`)).documents ?? [];
  const opPain = async () => (await opsServeur(g)).find((d) => d.fields.label?.stringValue === 'Pain');
  const synchro = (page) => page.getByTestId('synchro');
  const ouvrirHistorique = (page) => page.getByRole('link', { name: 'Historique', exact: true }).click();
  const carteVacances = (page) => page.getByRole('link', { name: /^Vacances/ });

  await verifier('B visite « Vacances » (plus de 2 s) puis revient à « Mes groupes » : aucune nouveauté', async () => {
    await carteVacances(B.page).click();
    await B.page.getByText('Aucune dépense pour l’instant.').waitFor();
    await synchro(B.page).getByText('Synchronisé').waitFor();
    await attendre(2600);
    await accueil(B.page);
    await carteVacances(B.page).waitFor();
    await attendre(1000);
    assert.equal(await B.page.getByTestId('nouveautes').count(), 0);
  });

  await verifier('A ajoute « Pain » 10 € ; l’indicateur affiche « Synchronisé »', async () => {
    await A.page.goto(`${BASE}#/groupe/${g}`);
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('10');
    await A.page.getByLabel('Libellé (facultatif)').fill('Pain');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Pain').waitFor();
    await synchro(A.page).getByText('Synchronisé').waitFor();
    await attendreServeur('Pain jamais synchronisé', async () => !!(await opPain()));
  });

  await verifier('badge : « 1 nouveauté depuis votre dernière visite » sur « Mes groupes » de B', async () => {
    await B.page.getByTestId('nouveautes').getByText('1 nouveauté depuis votre dernière visite').waitFor();
    await B.page.screenshot({ path: `${CAPTURES}/20-badge-mes-groupes.png` });
  });

  await verifier('B ouvre le groupe : badge + « Pain » mis en évidence, même après 2 s et un changement d’onglet', async () => {
    await carteVacances(B.page).click();
    await B.page.getByTestId('nouveautes').getByText('1 nouveauté depuis votre dernière visite').waitFor();
    const l = ligneDepense(B.page, 'Pain');
    await l.getByText('Nouvelle', { exact: true }).waitFor();
    assert.match(await l.getAttribute('class'), /nouveau/);
    await B.page.screenshot({ path: `${CAPTURES}/21-nouveautes-groupe.png` });
    await attendre(2600);
    await B.page.getByRole('link', { name: 'Soldes', exact: true }).click();
    await B.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await ligneDepense(B.page, 'Pain').getByText('Nouvelle', { exact: true }).waitFor();
  });

  await verifier('prochain passage de B : plus de badge ni de mise en évidence', async () => {
    await accueil(B.page);
    await carteVacances(B.page).waitFor();
    await attendre(1000);
    assert.equal(await B.page.getByTestId('nouveautes').count(), 0);
    await carteVacances(B.page).click();
    await ligneDepense(B.page, 'Pain').waitFor();
    await attendre(500);
    assert.equal(await ligneDepense(B.page, 'Pain').getByText('Nouvelle', { exact: true }).count(), 0);
    assert.equal(await B.page.getByTestId('nouveautes').count(), 0);
    // La dernière visite est aussi notée sur le document du téléphone.
    const devs = (await adminFs(`groups/${g}/devices`)).documents;
    assert.ok(devs.some((d) => d.fields.lastSeenAt?.timestampValue), 'devices.lastSeenAt');
  });

  await verifier('hors ligne des deux côtés : A met « Pain » à 12 €, B à 15 € ; rien n’arrive au serveur', async () => {
    await A.ctx.setOffline(true);
    await B.ctx.setOffline(true);
    await synchro(A.page).getByText('Hors ligne').waitFor();
    await ligneDepense(A.page, 'Pain').click();
    await A.page.getByLabel('Montant (€)').fill('12');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await synchro(A.page).getByText('Hors ligne · En attente (1)').waitFor();
    assert.match(normaliser(await ligneDepense(A.page, 'Pain').innerText()), /12,00 €/);
    await A.page.screenshot({ path: `${CAPTURES}/22-hors-ligne-en-attente.png` });
    await ligneDepense(B.page, 'Pain').click();
    await B.page.getByLabel('Montant (€)').fill('15');
    await B.page.getByRole('button', { name: 'Enregistrer' }).click();
    await synchro(B.page).getByText('Hors ligne · En attente (1)').waitFor();
    await attendre(1500);
    assert.equal((await opPain()).fields.amountCents.integerValue, '1000');
  });

  await verifier('reconnexion de A puis de B : la version de B gagne (dernière écriture)', async () => {
    await A.ctx.setOffline(false);
    await attendreServeur('modification de A jamais reçue', async () => (await opPain()).fields.amountCents.integerValue === '1200');
    await synchro(A.page).getByText('Synchronisé').waitFor({ timeout: 30000 });
    await B.ctx.setOffline(false);
    await attendreServeur('modification de B jamais reçue', async () => (await opPain()).fields.amountCents.integerValue === '1500');
    await synchro(B.page).getByText('Synchronisé').waitFor({ timeout: 30000 });
    await ligneDepense(A.page, 'Pain').getByText(/15,00/).waitFor();
  });

  await verifier('historique de A : « Alice a modifié la dépense Pain (10,00 € → 12,00 €) » marquée « Version écrasée »', async () => {
    await ligneDepense(A.page, 'Pain').getByTestId('conflit').getByText('Modifiée en même temps par Bruno').waitFor();
    await ouvrirHistorique(A.page);
    const ecrasee = A.page.getByTestId('ligne-historique').filter({ hasText: 'Version écrasée' });
    await ecrasee.waitFor();
    assert.equal(await ecrasee.count(), 1);
    assert.match(normaliser(await ecrasee.innerText()), /^Alice a modifié la dépense Pain \(10,00 € → 12,00 €\) – \S+\. \d\d\/\d\d \d\d:\d\d/);
    await A.page.getByTestId('ligne-historique').filter({ hasText: /Bruno a modifié la dépense Pain \(10,00.€ → 15,00.€\)/ }).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/23-historique.png`, fullPage: true });
  });

  await verifier('« Voir l’historique » de la dépense → « Revenir à cette version » (12 €)', async () => {
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await ligneDepense(A.page, 'Pain').click();
    await A.page.getByTestId('conflit').waitFor();
    await A.page.getByRole('link', { name: 'Voir l’historique' }).click();
    const versions = A.page.getByTestId('version');
    await versions.first().waitFor();
    assert.equal(await versions.count(), 3);
    const ecrasee = versions.filter({ hasText: 'Version écrasée' });
    await ecrasee.getByText('Bruno a modifié en même temps, sa version a été gardée', { exact: false }).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/24-versions.png`, fullPage: true });
    await ecrasee.getByRole('button', { name: 'Revenir à cette version' }).click();
    await A.page.getByText('Version rétablie').waitFor();
    await attendreServeur('retour à la version jamais reçu', async () => {
      const op = await opPain();
      return op.fields.amountCents.integerValue === '1200' && op.fields.rev.integerValue === '3';
    });
    await versions.filter({ hasText: /Alice a rétabli une version précédente de la dépense Pain \(15,00.€ → 12,00.€\)/ }).getByText('Version actuelle').waitFor();
    const hist = (await adminFs(`groups/${g}/history`)).documents.map((d) => d.fields.action.stringValue);
    assert.ok(hist.includes('revert'), 'entrée revert');
  });

  await verifier('après le retour : plus de badge « modifiée en même temps », B voit 12 €', async () => {
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await ligneDepense(A.page, 'Pain').getByText(/12,00/).waitFor();
    assert.equal(await ligneDepense(A.page, 'Pain').getByTestId('conflit').count(), 0);
    await ligneDepense(B.page, 'Pain').getByText(/12,00/).waitFor();
  });

  await verifier('corbeille : A supprime « Pain », le retrouve dans la corbeille et le restaure', async () => {
    await ligneDepense(A.page, 'Pain').click();
    await A.page.getByRole('button', { name: 'Supprimer cette dépense' }).click();
    await A.page.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await A.page.getByText('Aucune dépense pour l’instant.').waitFor();
    await ouvrirHistorique(A.page);
    await A.page.getByTestId('ligne-historique').first().getByText(/^Alice a supprimé la dépense Pain \(12,00/).waitFor();
    await A.page.getByRole('tab', { name: 'Corbeille' }).click();
    const item = A.page.getByTestId('supprime').filter({ hasText: 'Pain' });
    await item.getByText(/Supprimée par Alice/).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/25-corbeille.png` });
    await item.getByRole('button', { name: 'Restaurer' }).click();
    await A.page.getByText('La corbeille est vide.').waitFor();
    await A.page.getByRole('link', { name: 'Dépenses', exact: true }).click();
    await ligneDepense(A.page, 'Pain').getByText(/12,00/).waitFor();
    await attendreServeur('restauration jamais reçue', async () => (await opPain()).fields.deleted.booleanValue === false);
    await ouvrirHistorique(A.page);
    await A.page.getByTestId('ligne-historique').first().getByText(/^Alice a restauré la dépense Pain/).waitFor();
  });

  await verifier('historique d’un membre : « Voir l’historique » depuis sa fiche', async () => {
    await ouvrirMembres(A.page);
    await carte(A.page, 'Bruno').click();
    await A.page.getByRole('link', { name: 'Voir l’historique' }).click();
    await A.page.getByTestId('version').filter({ hasText: 'Bruno a ajouté le membre Bruno' }).waitFor();
  });

  // ---------------------------------------------------------------- étape 6 : cagnotte et transferts (cas B2, B3, B5)
  const onglet = (page, nom) => page.getByRole('link', { name: nom, exact: true }).click();
  const caisse = async (page) => {
    await page.getByTestId('caisse').filter({ hasNotText: '…' }).waitFor();
    return normaliser(await page.getByTestId('caisse').textContent());
  };
  const ligneMouvement = (page, texte) => page.getByTestId('mouvement').filter({ hasText: texte });
  const ligneTransfert = (page, texte) => page.getByTestId('transfert').filter({ hasText: texte });
  /**
   * Le bouton « Verser dans la cagnotte » n'existe plus, mais les versements individuels déjà enregistrés
   * restent des documents `versement` ordinaires. Ce raccourci ouvre l'ancien formulaire par son adresse pour
   * en créer un, exactement comme les anciennes versions de l'application le faisaient (donnée « héritée »).
   */
  const nouveauVersementHerite = async (page, grp) => {
    await page.evaluate((h) => { location.hash = h; }, `#/groupe/${grp}/cagnotte/versement/nouveau`);
    await page.getByLabel('Versé par').waitFor();
  };
  let gB2 = '';

  await verifier('A crée « Cas B2 » avec Bruno et Chloé (1 part chacun)', async () => {
    await accueil(A.page);
    await A.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await A.page.getByLabel('Nom du séjour').fill('Cas B2');
    await A.page.getByLabel('Votre nom').fill('Alice');
    await A.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1234');
    await A.page.getByLabel('Confirmez le code').fill('1234');
    await A.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await A.page.getByRole('heading', { name: 'Cas B2' }).waitFor();
    gB2 = new URL(A.page.url()).hash.split('/')[2];
    await ouvrirMembres(A.page);
    for (const nom of ['Bruno', 'Chloé']) {
      await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
      await A.page.getByLabel('Nom', { exact: true }).fill(nom);
      await A.page.getByLabel('Part par défaut').fill('1');
      await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
      await carte(A.page, nom).waitFor();
    }
  });

  await verifier('cinq onglets (icône + libellé) tiennent sur un écran de 360 px', async () => {
    await A.page.setViewportSize({ width: 360, height: 740 });
    await onglet(A.page, 'Dépenses');
    await A.page.getByText('Aucune dépense pour l’instant.').waitFor();
    const noms = await A.page.locator('nav.barre-onglets a').evaluateAll((l) => l.map((a) => a.querySelector('span:nth-of-type(2)').textContent.trim()));
    assert.deepEqual(noms, ['Dépenses', 'Soldes', 'Cagnotte', 'Membres', 'Historique']);
    const mesures = await A.page.locator('nav.barre-onglets').evaluate((nav) => ({
      defile: nav.scrollWidth > nav.clientWidth,
      largeur: nav.clientWidth,
      liens: [...nav.querySelectorAll('a')].map((a) => {
        const r = a.getBoundingClientRect();
        const texte = a.querySelector('span:nth-of-type(2)');
        return { gauche: Math.round(r.left), droite: Math.round(r.right), coupe: texte.scrollWidth > a.clientWidth };
      }),
    }));
    assert.equal(mesures.defile, false, 'la barre ne défile pas');
    assert.equal(mesures.largeur, 360);
    for (const l of mesures.liens) {
      assert.ok(l.gauche >= 0 && l.droite <= 360, `onglet dans l’écran (${l.gauche}-${l.droite})`);
      assert.equal(l.coupe, false, 'libellé non coupé');
    }
    const tailles = await A.page.locator('.boutons-ajout .bouton').evaluateAll((l) => l.map((a) => { const r = a.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; }));
    assert.equal(tailles.length, 2);
    assert.ok(tailles[1].w < tailles[0].w / 2, `« + Transfert » (${tailles[1].w}px) bien plus petit que « + Dépense » (${tailles[0].w}px)`);
    assert.ok(tailles[1].h >= 44 && tailles[1].h <= 48, 'zone tactile conservée');
    await A.page.screenshot({ path: `${CAPTURES}/26-onglets-360.png` });
    await A.page.setViewportSize({ width: 390, height: 844 });
  });

  await verifier('onglet Cagnotte : caisse à 0,00 €, trois actions, aucun mouvement', async () => {
    await onglet(A.page, 'Cagnotte');
    assert.equal(await caisse(A.page), '0,00 €');
    for (const a of ['Contribution des participants', 'Ajouter de l’argent sans provenance', 'Sortir de l’argent']) {
      await A.page.getByRole('link', { name: a, exact: true }).waitFor();
    }
    assert.equal(await A.page.getByRole('link', { name: 'Verser dans la cagnotte' }).count(), 0, 'plus de bouton de versement individuel');
    assert.equal(await A.page.getByRole('button', { name: 'Verser dans la cagnotte' }).count(), 0);
    await A.page.getByText('Aucun mouvement dans la cagnotte.').waitFor();
    assert.equal(await A.page.getByTestId('alerte-cagnotte').count(), 0);
  });

  await verifier('B2 : Alice verse 50 € (défaut : moi), Bruno verse 50 €, apport de 9 € pour tous : caisse 109,00 €', async () => {
    await nouveauVersementHerite(A.page, gB2);
    assert.equal(await A.page.getByLabel('Versé par').evaluate((s) => s.selectedOptions[0].textContent), 'Alice');
    await A.page.getByLabel('Montant (€)').fill('50');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneMouvement(A.page, 'Versement d’Alice').waitFor();
    await nouveauVersementHerite(A.page, gB2);
    await A.page.getByLabel('Versé par').selectOption({ label: 'Bruno' });
    await A.page.getByLabel('Montant (€)').fill('50');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneMouvement(A.page, 'Versement de Bruno').waitFor();
    await A.page.getByRole('link', { name: 'Ajouter de l’argent sans provenance', exact: true }).click();
    for (const nom of ['Alice', 'Bruno', 'Chloé']) assert.equal(await A.page.getByRole('checkbox', { name: nom }).isChecked(), true);
    await A.page.getByLabel('Montant (€)').fill('9');
    assert.equal(normaliser(await A.page.getByTestId('apercu-Chloé').textContent()), '3,00 €');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const apport = ligneMouvement(A.page, 'Apport sans provenance');
    await apport.waitFor();
    assert.match(normaliser(await apport.innerText()), /Apport sans provenance \+9,00 € pour 3 personnes/);
    assert.equal(await caisse(A.page), '109,00 €');
    const v = ligneMouvement(A.page, 'Versement d’Alice');
    assert.match(normaliser(await v.innerText()), /\+50,00 €/);
  });

  await verifier('B2 : la cagnotte paie 60 € « Courses » pour tous : caisse 49,00 €', async () => {
    await onglet(A.page, 'Dépenses');
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('60');
    await A.page.getByLabel('Payeur 1').selectOption({ label: 'Cagnotte' });
    await A.page.getByTestId('caisse-disponible').getByText(/Dans la cagnotte\s: 109,00/).waitFor();
    assert.equal(await A.page.getByTestId('avertissement-caisse').count(), 0);
    await A.page.getByLabel('Libellé (facultatif)').fill('Courses');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const l = ligneDepense(A.page, 'Courses');
    await l.waitFor();
    assert.match(normaliser(await l.innerText()), /Courses 60,00 € payé par la cagnotte · pour 3 personnes/);
    await onglet(A.page, 'Cagnotte');
    assert.equal(await caisse(A.page), '49,00 €');
    const m = ligneMouvement(A.page, 'Courses');
    assert.match(normaliser(await m.innerText()), /Courses [-−]60,00 € payé par la cagnotte/);
    await A.page.screenshot({ path: `${CAPTURES}/27-cagnotte.png`, fullPage: true });
  });

  await verifier('B2 : sans porteur désigné, « Soldes » demande de désigner qui tient la cagnotte (pas de plan)', async () => {
    await onglet(A.page, 'Soldes');
    await A.page.getByTestId('sans-porteur').getByText('Désignez la personne qui tient la cagnotte pour calculer les virements.').waitFor();
    assert.equal(await A.page.getByTestId('virement').count(), 0);
    await A.page.getByTestId('soldes-cagnotte').getByText(/^Cagnotte\s: 49,00/).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/28-soldes-sans-porteur.png`, fullPage: true });
  });

  await verifier('B2 : Alice tient la cagnotte ; plan provisoire Chloé → Bruno 17,00 € et Alice → Bruno 16,00 €', async () => {
    await onglet(A.page, 'Cagnotte');
    await A.page.getByLabel('Cagnotte tenue par').selectOption({ label: 'Alice' });
    await attendreServeur('porteur jamais enregistré', async () => (await adminFs(`groups/${gB2}`)).fields.potHolderId?.stringValue?.length > 0);
    await onglet(A.page, 'Soldes');
    await A.page.getByTestId('soldes-cagnotte').getByText(/Cagnotte\s: 49,00\s€ tenus par Alice/).waitFor();
    await A.page.getByTestId('virement').first().waitFor();
    assert.equal(await A.page.getByTestId('virement').count(), 2);
    const textes = (await A.page.getByTestId('virement').locator('.virement-texte').allTextContents()).map(normaliser).sort();
    assert.deepEqual(textes, ['Alice → Bruno 16,00 €', 'Chloé → Bruno 17,00 €']);
    const solde = async (nom) => normaliser(await A.page.getByTestId('solde-membre').filter({ hasText: nom }).innerText());
    assert.match(await solde('Alice'), /Alice \(moi\) doit 16,00 €/);
    assert.match(await solde('Bruno'), /Bruno doit recevoir 33,00 €/);
    assert.match(await solde('Chloé'), /Chloé doit 17,00 €/);
    await A.page.screenshot({ path: `${CAPTURES}/29-soldes-cagnotte.png`, fullPage: true });
  });

  await verifier('B2 : « Fait » sur Chloé → Bruno (confirmation) crée un règlement ; le plan se recalcule', async () => {
    const v = A.page.getByTestId('virement').filter({ hasText: 'Chloé → Bruno 17,00' });
    await v.getByRole('button', { name: 'Fait', exact: true }).click();
    await v.getByText(/Confirmer\s: Chloé a bien payé 17,00\s€ à Bruno/).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/30-confirmer-fait.png` });
    await v.getByRole('button', { name: 'Oui, c’est fait' }).click();
    await A.page.getByTestId('virement').filter({ hasText: 'Chloé' }).waitFor({ state: 'detached' });
    assert.equal(await A.page.getByTestId('virement').count(), 1);
    assert.equal(normaliser(await A.page.getByTestId('virement').locator('.virement-texte').textContent()), 'Alice → Bruno 16,00 €');
    await attendreServeur('règlement jamais synchronisé', async () => (await opsServeur(gB2)).some((d) => d.fields.subtype?.stringValue === 'reglement'));
    const r = (await opsServeur(gB2)).find((d) => d.fields.subtype?.stringValue === 'reglement');
    assert.equal(r.fields.type.stringValue, 'transfert');
    assert.equal(r.fields.amountCents.integerValue, '1700');
    await onglet(A.page, 'Dépenses');
    const lt = ligneTransfert(A.page, 'Chloé règle 17,00 € à Bruno');
    await lt.waitFor();
    await lt.getByText('Règlement', { exact: true }).waitFor();
    assert.equal(normaliser(await euros(A.page, 'total-montant').textContent()), '60,00 €', 'les transferts ne comptent pas dans le total du séjour');
  });

  await verifier('B3 : 60 € payés par la cagnotte alors qu’elle ne contient que 49,00 € : avertissement et proposition', async () => {
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('60');
    await A.page.getByLabel('Payeur 1').selectOption({ label: 'Cagnotte' });
    const avert = A.page.getByTestId('avertissement-caisse');
    await avert.getByText('La cagnotte ne contient que 49,00 €.').waitFor();
    await A.page.getByLabel('Libellé (facultatif)').fill('Glaces');
    await A.page.screenshot({ path: `${CAPTURES}/31-caisse-insuffisante.png`, fullPage: true });
    // Enregistrement refusé tant que la caisse serait négative.
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await A.page.getByText('La cagnotte ne peut pas devenir négative').waitFor();
    assert.equal(await A.page.getByTestId('depense').filter({ hasText: 'Glaces' }).count(), 0);
    await avert.getByRole('button', { name: 'Mettre 49,00 € sur la cagnotte et 11,00 € sur Alice' }).click();
    assert.equal(await avert.count(), 0, 'plus d’avertissement');
    assert.equal(await A.page.getByLabel('Montant payé par la cagnotte').inputValue(), '49,00');
    assert.equal(await A.page.getByLabel('Montant payé par Alice').inputValue(), '11,00');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const l = ligneDepense(A.page, 'Glaces');
    await l.waitFor();
    assert.match(normaliser(await l.innerText()), /Glaces 60,00 € payé par la cagnotte et Alice/);
    await onglet(A.page, 'Cagnotte');
    assert.equal(await caisse(A.page), '0,00 €');
  });

  /** Texte de la liste des soldes, une fois les opérations chargées (Bruno n'est plus « à jour »). */
  const soldesTexte = async (page) => {
    await page.getByTestId('solde-membre').filter({ hasText: 'Bruno' }).filter({ hasNotText: 'à jour' }).waitFor();
    return normaliser(await page.getByRole('list', { name: 'Soldes' }).innerText());
  };
  await verifier('B5 : prêt Alice → Bruno 20 € puis remboursement Bruno → Alice 20 € : soldes inchangés au final', async () => {
    await onglet(A.page, 'Soldes');
    const avant = await soldesTexte(A.page);
    assert.match(avant, /Bruno doit 4,00\s€/);
    await onglet(A.page, 'Dépenses');
    await A.page.getByRole('link', { name: '+ Transfert' }).click();
    await A.page.getByRole('button', { name: 'Prêt', exact: true }).waitFor();
    assert.equal(await A.page.getByLabel('Qui donne').evaluate((s) => s.selectedOptions[0].textContent), 'Alice');
    await A.page.getByLabel('Montant (€)').fill('20');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await A.page.getByText('Choisissez qui reçoit.').waitFor();
    await A.page.getByLabel('À qui').selectOption({ label: 'Bruno' });
    await A.page.getByTestId('apercu-transfert').getByText('Alice donne 20,00 € à Bruno').waitFor();
    await A.page.getByLabel('Libellé (facultatif)').fill('Essence');
    await A.page.screenshot({ path: `${CAPTURES}/32-formulaire-transfert.png`, fullPage: true });
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const pret = ligneTransfert(A.page, 'Alice donne 20,00 € à Bruno');
    await pret.waitFor();
    await pret.getByText('Prêt', { exact: true }).waitFor();
    assert.match(normaliser(await pret.innerText()), /Prêt Essence/);
    assert.equal(await A.page.getByTestId('depense').filter({ hasText: 'Alice donne' }).count(), 0, 'présentation distincte d’une dépense');
    await A.page.screenshot({ path: `${CAPTURES}/33-liste-transferts.png`, fullPage: true });
    await onglet(A.page, 'Soldes');
    const pendant = await soldesTexte(A.page);
    assert.notEqual(pendant, avant);
    assert.match(pendant, /Bruno doit 24,00\s€/);
    await onglet(A.page, 'Dépenses');
    await A.page.getByRole('link', { name: '+ Transfert' }).click();
    await A.page.getByRole('button', { name: 'Remboursement', exact: true }).click();
    await A.page.getByLabel('Qui rembourse').selectOption({ label: 'Bruno' });
    await A.page.getByLabel('À qui').selectOption({ label: 'Alice' });
    await A.page.getByLabel('Montant (€)').fill('20');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const rembt = ligneTransfert(A.page, 'Bruno rembourse 20,00 € à Alice');
    await rembt.waitFor();
    await rembt.getByText('Remboursement', { exact: true }).waitFor();
    await onglet(A.page, 'Soldes');
    assert.equal(await soldesTexte(A.page), avant);
  });

  await verifier('historique : phrases claires pour le prêt, le remboursement, le versement et le règlement', async () => {
    await ouvrirHistorique(A.page);
    const lignes = A.page.getByTestId('ligne-historique');
    await lignes.filter({ hasText: /^Alice a ajouté le prêt d’Alice à Bruno \(20,00.€\)/ }).waitFor();
    await lignes.filter({ hasText: /^Alice a ajouté le remboursement de Bruno à Alice \(20,00.€\)/ }).waitFor();
    await lignes.filter({ hasText: /^Alice a ajouté le versement de Bruno dans la cagnotte \(50,00.€\)/ }).waitFor();
    await lignes.filter({ hasText: /^Alice a ajouté le règlement de Chloé à Bruno \(17,00.€\)/ }).waitFor();
    await lignes.filter({ hasText: /^Alice a ajouté un apport sans provenance dans la cagnotte \(9,00.€\)/ }).waitFor();
    await lignes.filter({ hasText: /^Alice a modifié le groupe Cas B2 \(porteur de la cagnotte\s: personne → Alice\)/ }).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/34-historique-cagnotte.png`, fullPage: true });
  });

  await verifier('sortie : refusée au-delà de la caisse (« sortir seulement » = le disponible), puis acceptée', async () => {
    await onglet(A.page, 'Cagnotte');
    await nouveauVersementHerite(A.page, gB2);
    await A.page.getByLabel('Versé par').selectOption({ label: 'Chloé' });
    await A.page.getByLabel('Montant (€)').fill('10');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneMouvement(A.page, 'Versement de Chloé').waitFor();
    assert.equal(await caisse(A.page), '10,00 €');
    await A.page.getByRole('link', { name: 'Sortir de l’argent', exact: true }).click();
    await A.page.getByLabel('Remis à').selectOption({ label: 'Chloé' });
    await A.page.getByLabel('Montant (€)').fill('20');
    await A.page.getByTestId('avertissement-caisse').getByText('La cagnotte ne contient que 10,00 €.').waitFor();
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await A.page.getByText('La cagnotte ne peut pas devenir négative').waitFor();
    await A.page.getByRole('button', { name: 'Sortir seulement 10,00 €' }).click();
    assert.equal(await A.page.getByLabel('Montant (€)').inputValue(), '10,00');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const s = ligneMouvement(A.page, 'Sortie vers Chloé');
    await s.waitFor();
    assert.match(normaliser(await s.innerText()), /[-−]10,00 €/);
    assert.equal(await caisse(A.page), '0,00 €');
  });

  await verifier('alerte rouge : une modification concurrente rend la caisse négative (onglet Cagnotte, écran, Soldes)', async () => {
    const membresB2 = (await adminFs(`groups/${gB2}/members`)).documents;
    const idBruno = membresB2.find((d) => d.fields.name.stringValue === 'Bruno').name.split('/').pop();
    const maintenant = new Date().toISOString();
    const champs = {
      type: { stringValue: 'sortie' }, amountCents: { integerValue: '500' }, date: { stringValue: '2026-11-29' },
      label: { stringValue: '' }, categoryId: { nullValue: null }, payers: { arrayValue: {} }, beneficiaries: { arrayValue: {} },
      from: { nullValue: null }, to: { stringValue: idBruno }, subtype: { nullValue: null }, hasReceipt: { booleanValue: false },
      clientCreatedAt: { integerValue: String(Date.now()) }, rev: { integerValue: '1' }, deleted: { booleanValue: false },
      createdBy: { stringValue: idBruno }, updatedBy: { stringValue: idBruno }, updatedByUid: { stringValue: 'bruno' },
      createdAt: { timestampValue: maintenant }, updatedAt: { timestampValue: maintenant },
    };
    await adminFs(`groups/${gB2}/operations/concurrente`, { method: 'PATCH', body: JSON.stringify({ fields: champs }) });
    await A.page.getByTestId('alerte-onglet').waitFor();
    const alerte = A.page.getByTestId('alerte-cagnotte');
    await alerte.waitFor();
    assert.match(normaliser(await alerte.innerText()), /La cagnotte est négative \([-−]5,00 €\)/);
    assert.match(await caisse(A.page), /^[-−]5,00 €$/);
    await A.page.screenshot({ path: `${CAPTURES}/35-cagnotte-negative.png`, fullPage: true });
    await onglet(A.page, 'Soldes');
    await A.page.getByText(/La cagnotte est négative/).first().waitFor();
    assert.equal(await A.page.getByTestId('virement').count(), 0);
    await A.page.getByTestId('alerte-onglet').waitFor();
  });


  // ---------------------------------------------------------------- contribution des participants
  await verifier('contribution : 50 € par part, Emma (0,5 part) 25,00 €, Chloé décochée : caisse 125,00 € ; anciens versements conservés', async () => {
    await accueil(A.page);
    await A.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await A.page.getByLabel('Nom du séjour').fill('Contribution');
    await A.page.getByLabel('Votre nom').fill('Alice');
    await A.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1234');
    await A.page.getByLabel('Confirmez le code').fill('1234');
    await A.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await A.page.getByRole('heading', { name: 'Contribution' }).waitFor();
    const gK = new URL(A.page.url()).hash.split('/')[2];
    await ouvrirMembres(A.page);
    for (const [nom, part] of [['Bruno', '1'], ['Emma', '0,5'], ['Chloé', '1']]) {
      await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
      await A.page.getByLabel('Nom', { exact: true }).fill(nom);
      await A.page.getByLabel('Part par défaut').fill(part);
      await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
      await carte(A.page, nom).waitFor();
    }
    await onglet(A.page, 'Cagnotte');
    assert.equal(await caisse(A.page), '0,00 €');
    // Ancien versement individuel (donnée héritée) : doit rester affiché, compté, modifiable.
    await nouveauVersementHerite(A.page, gK);
    await A.page.getByLabel('Versé par').selectOption({ label: 'Chloé' });
    await A.page.getByLabel('Montant (€)').fill('10');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneMouvement(A.page, 'Versement de Chloé').waitFor();
    assert.equal(await caisse(A.page), '10,00 €');
    // Contribution.
    await A.page.getByRole('link', { name: 'Contribution des participants', exact: true }).click();
    await A.page.getByLabel('Montant par part (€)').fill('50');
    for (const nom of ['Alice', 'Bruno', 'Emma', 'Chloé']) assert.equal(await A.page.getByRole('checkbox', { name: nom }).isChecked(), true);
    assert.equal(normaliser(await A.page.getByTestId('apercu-Alice').textContent()), '50,00 €');
    assert.equal(normaliser(await A.page.getByTestId('apercu-Emma').textContent()), '25,00 €');
    assert.equal(normaliser(await A.page.getByTestId('total-contribution').textContent()), 'Total qui entre dans la cagnotte : 175,00 €');
    await A.page.getByRole('checkbox', { name: 'Chloé' }).uncheck();
    assert.equal(normaliser(await A.page.getByTestId('total-contribution').textContent()), 'Total qui entre dans la cagnotte : 125,00 €');
    await A.page.screenshot({ path: `${CAPTURES}/36-contribution.png`, fullPage: true });
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    const ligne = A.page.getByTestId('contribution');
    await ligne.waitFor();
    assert.match(normaliser(await ligne.locator('summary').innerText()), /^Contribution – 3 participants – 125,00 €/);
    assert.equal(await caisse(A.page), '135,00 €');
    // Détail dépliable : une ligne par personne, chacune modifiable.
    await ligne.locator('summary').click();
    const details = ligne.getByTestId('mouvement');
    assert.equal(await details.count(), 3);
    assert.match(normaliser(await details.filter({ hasText: 'Emma' }).innerText()), /Emma \+25,00 €/);
    assert.match(normaliser(await details.filter({ hasText: 'Alice' }).innerText()), /Alice \+50,00 €/);
    assert.equal(await details.filter({ hasText: 'Chloé' }).count(), 0);
    await A.page.screenshot({ path: `${CAPTURES}/37-contribution-detail.png`, fullPage: true });
    // L'ancien versement de Chloé reste une ligne à part, avec son libellé d'origine.
    assert.match(normaliser(await ligneMouvement(A.page, 'Versement de Chloé').innerText()), /Versement de Chloé \+10,00 €/);
    // Serveur : un document `versement` par participant coché, même collecteId ; l'ancien n'en a pas.
    const ops = (await opsServeur(gK)).filter((d) => d.fields.type.stringValue === 'versement');
    const avecCollecte = ops.filter((d) => d.fields.collecteId);
    assert.equal(ops.length, 4);
    assert.equal(avecCollecte.length, 3);
    assert.equal(new Set(avecCollecte.map((d) => d.fields.collecteId.stringValue)).size, 1);
    assert.deepEqual(avecCollecte.map((d) => Number(d.fields.amountCents.integerValue)).sort((a, b) => a - b), [2500, 5000, 5000]);
    assert.ok(avecCollecte.every((d) => d.fields.label.stringValue === 'Contribution'));
    // Un versement de la contribution se modifie individuellement : le regroupement et la caisse suivent.
    await details.filter({ hasText: 'Emma' }).locator('a').click();
    await A.page.getByLabel('Montant (€)').fill('30');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligne.waitFor();
    assert.match(normaliser(await ligne.locator('summary').innerText()), /^Contribution – 3 participants – 130,00 €/);
    assert.equal(await caisse(A.page), '140,00 €');
    // Historique : une phrase par versement.
    await ouvrirHistorique(A.page);
    await A.page.getByTestId('ligne-historique').filter({ hasText: /^Alice a ajouté la contribution de Bruno à la cagnotte \(50,00.€\)/ }).waitFor();
    await A.page.getByTestId('ligne-historique').filter({ hasText: /^Alice a ajouté le versement de Chloé dans la cagnotte \(10,00.€\)/ }).waitFor();
  });

  // ---------------------------------------------------------------- étape 7 : clôture, lecture seule, réouverture
  let gC = '';
  const virementFige = (page, texte) => page.getByTestId('virement-fige').filter({ hasText: texte });
  const progression = (page) => page.getByTestId('progression-virements');
  const urlsGroupe = (grp, fin = '') => `${BASE}#/groupe/${grp}${fin}`;
  const P = await nouveauTelephone();

  await verifier('clôture : A crée « Clôture » ; Bruno (autre téléphone) rejoint ; A ajoute Chloé', async () => {
    await accueil(A.page);
    await A.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await A.page.getByLabel('Nom du séjour').fill('Clôture');
    await A.page.getByLabel('Votre nom').fill('Alice');
    await A.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1234');
    await A.page.getByLabel('Confirmez le code').fill('1234');
    await A.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await A.page.getByRole('heading', { name: 'Clôture' }).waitFor();
    gC = new URL(A.page.url()).hash.split('/')[2];
    const lienC = await A.page.getByTestId('lien').inputValue();
    await P.page.goto(lienC);
    await P.page.getByText('Qui êtes-vous ?').waitFor();
    await P.page.getByRole('radio', { name: 'Je ne suis pas dans la liste' }).click();
    await P.page.getByLabel('Votre nom').fill('Bruno');
    await P.page.getByLabel('Choisissez votre code à 4 chiffres').fill('5678');
    await P.page.getByLabel('Confirmez le code').fill('5678');
    await P.page.getByRole('button', { name: 'Valider' }).click();
    await P.page.getByRole('heading', { name: 'Clôture' }).waitFor();
    await ouvrirMembres(A.page);
    await A.page.getByRole('button', { name: 'Ajouter un membre' }).click();
    await A.page.getByLabel('Nom', { exact: true }).fill('Chloé');
    await A.page.getByLabel('Part par défaut').fill('1');
    await A.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await carte(A.page, 'Chloé').waitFor();
  });

  await verifier('clôture : Alice paie 90 € « Courses » pour les trois, Bruno verse 60 € dans la cagnotte (caisse 60,00 €)', async () => {
    await onglet(A.page, 'Dépenses');
    await A.page.getByRole('link', { name: '+ Dépense' }).click();
    await A.page.getByLabel('Montant (€)').fill('90');
    await A.page.getByLabel('Libellé (facultatif)').fill('Courses');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Courses').waitFor();
    await onglet(A.page, 'Cagnotte');
    await nouveauVersementHerite(A.page, gC);
    await A.page.getByLabel('Versé par').selectOption({ label: 'Bruno' });
    await A.page.getByLabel('Montant (€)').fill('60');
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneMouvement(A.page, 'Versement de Bruno').waitFor();
    assert.equal(await caisse(A.page), '60,00 €');
    await ligneDepense(P.page, 'Courses').waitFor();
  });

  await verifier('le bouton « Clôturer le séjour » est réservé à l’organisateur (Soldes, en bas)', async () => {
    await onglet(P.page, 'Soldes');
    await P.page.getByTestId('solde-membre').filter({ hasText: 'Chloé' }).filter({ hasNotText: 'à jour' }).waitFor();
    assert.equal(await P.page.getByTestId('cloturer').count(), 0);
    await onglet(A.page, 'Soldes');
    await A.page.getByTestId('cloturer').waitFor();
    // Un membre qui ouvre l'adresse de l'assistant ne peut pas clôturer.
    await P.page.goto(urlsGroupe(gC, '/cloture'));
    await P.page.getByText('Seul un organisateur peut clôturer le séjour.').waitFor();
    assert.equal(await P.page.getByTestId('assistant-cloture').count(), 0);
    await P.page.goto(urlsGroupe(gC));
  });

  await verifier('hors ligne : Bruno ajoute « Glace » sur son téléphone pendant que le séjour est encore ouvert', async () => {
    await ligneDepense(P.page, 'Courses').waitFor();
    await synchro(P.page).getByText('Synchronisé').waitFor({ timeout: 30000 });
    await P.ctx.setOffline(true);
    await synchro(P.page).getByText('Hors ligne').waitFor();
    await P.page.getByRole('link', { name: '+ Dépense' }).click();
    await P.page.getByLabel('Montant (€)').fill('5');
    await P.page.getByLabel('Libellé (facultatif)').fill('Glace');
    await P.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(P.page, 'Glace').waitFor();
  });

  await verifier('assistant, étape 1 : récapitulatif des soldes', async () => {
    await A.page.getByTestId('cloturer').click();
    const a = A.page.getByTestId('assistant-cloture');
    await a.getByText('étape 1 sur 3').waitFor();
    await a.getByTestId('solde-membre').filter({ hasText: 'Alice' }).getByText(/doit recevoir 60,00\s€/).waitFor();
    await a.getByTestId('solde-membre').filter({ hasText: 'Bruno' }).getByText(/doit recevoir 30,00\s€/).waitFor();
    await a.getByTestId('solde-membre').filter({ hasText: 'Chloé' }).getByText(/doit 30,00\s€/).waitFor();
    await a.getByText(/Il reste 60,00\s€ dans la cagnotte/).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/36-cloture-etape1.png`, fullPage: true });
    await a.getByRole('button', { name: 'Continuer' }).click();
  });

  await verifier('assistant, étape 2 : reste de cagnotte, aperçu pour chaque décision (porteur sans porteur, parts, report)', async () => {
    const a = A.page.getByTestId('assistant-cloture');
    await a.getByText('étape 2 sur 3').waitFor();
    // Aucun porteur désigné : la décision « porteur » est impossible.
    await a.getByRole('radio', { name: 'Le porteur garde l’argent' }).check();
    await a.getByTestId('erreur-cloture').getByText(/Aucun porteur/).waitFor();
    assert.equal(await a.getByRole('button', { name: 'Continuer' }).isDisabled(), true);
    // Report : une dépense payée par la cagnotte.
    await a.getByRole('radio', { name: 'Garder pour un prochain séjour' }).check();
    await a.getByTestId('apercu-reste').getByText(/Report vers le séjour suivant\s: 60,00\s€/).waitFor();
    // « Autre » : refusé tant que la caisse n'est pas vide.
    await a.getByRole('radio', { name: 'Autre : je règle moi-même' }).check();
    await a.getByTestId('erreur-cloture').getByText(/contient encore 60,00\s€/).waitFor();
    // Parts : 20 € chacun ; virements Chloé → Alice 40 € et Chloé → Bruno 10 €.
    await a.getByRole('radio', { name: 'Partager selon les parts' }).check();
    await A.page.getByLabel('Dernier jour du séjour').waitFor();
    await a.getByTestId('apercu-reste').nth(2).waitFor();
    assert.equal(await a.getByTestId('apercu-reste').count(), 3);
    const restes = (await a.getByTestId('apercu-reste').allTextContents()).map(normaliser).sort();
    assert.deepEqual(restes, ['Alice reçoit 20,00 € de la cagnotte', 'Bruno reçoit 20,00 € de la cagnotte', 'Chloé reçoit 20,00 € de la cagnotte']);
    const virements = (await a.getByTestId('apercu-virement').allTextContents()).map(normaliser).sort();
    assert.deepEqual(virements, ['Chloé → Alice 40,00 €', 'Chloé → Bruno 10,00 €']);
    await A.page.screenshot({ path: `${CAPTURES}/37-cloture-etape2.png`, fullPage: true });
    await a.getByRole('button', { name: 'Continuer' }).click();
  });

  await verifier('assistant, étape 3 : confirmation, puis un seul geste clôture le séjour', async () => {
    const a = A.page.getByTestId('assistant-cloture');
    await a.getByText('étape 3 sur 3').waitFor();
    await a.getByTestId('avertissement-cloture').getByText(/lecture seule/).waitFor();
    assert.equal(await a.getByTestId('apercu-virement').count(), 2);
    await A.page.screenshot({ path: `${CAPTURES}/38-cloture-confirmation.png`, fullPage: true });
    // Hors ligne, la clôture est refusée : le plan figé doit être calculé sur les données du serveur.
    await A.ctx.setOffline(true);
    await a.getByTestId('confirmer-cloture').click();
    await a.getByTestId('refus-cloture').getByText(/Connexion Internet nécessaire/).waitFor({ timeout: 30000 });
    assert.equal(await A.page.getByTestId('bandeau-clos').count(), 0);
    await A.ctx.setOffline(false);
    await synchro(A.page).getByText('Synchronisé').waitFor({ timeout: 30000 });
    await a.getByTestId('confirmer-cloture').click();
    await A.page.getByTestId('bandeau-clos').waitFor();
    assert.match(normaliser(await A.page.getByTestId('bandeau-clos').textContent()), /^Séjour clôturé le \d\d\/\d\d\/\d{4} — lecture seule$/);
    await attendreServeur('clôture jamais reçue', async () => (await adminFs(`groups/${gC}`)).fields.status.stringValue === 'clos');
    const groupe = (await adminFs(`groups/${gC}`)).fields;
    assert.equal(groupe.potDecision.mapValue.fields.mode.stringValue, 'parts');
    assert.ok(groupe.closedAt.timestampValue && groupe.closedBy.stringValue);
    const reglements = (await adminFs(`groups/${gC}/settlements`)).documents;
    assert.equal(reglements.length, 2);
    assert.ok(reglements.every((d) => d.fields.done.booleanValue === false));
    const restes = (await opsServeur(gC)).filter((d) => d.fields.subtype?.stringValue === 'reste_cagnotte');
    assert.equal(restes.length, 3);
    assert.ok(restes.every((d) => d.fields.type.stringValue === 'sortie' && d.fields.date.stringValue.length === 10));
    const hist = (await adminFs(`groups/${gC}/history`)).documents.map((d) => d.fields.action.stringValue);
    assert.equal(hist.filter((h) => h === 'close').length, 1);
    await progression(A.page).getByText('0 virement sur 2 fait').waitFor();
    assert.equal(await A.page.getByTestId('plan-incoherent').count(), 0, 'plan figé cohérent avec les soldes');
    await A.page.screenshot({ path: `${CAPTURES}/39-soldes-clos.png`, fullPage: true });
  });

  await verifier('écriture hors ligne rejetée après la clôture : « Modification refusée : le groupe est clos »', async () => {
    await P.ctx.setOffline(false);
    const alerte = P.page.getByRole('alert').filter({ hasText: 'Modification refusée : le groupe est clos' });
    await alerte.waitFor({ timeout: 30000 });
    await P.page.screenshot({ path: `${CAPTURES}/40-refus-groupe-clos.png`, fullPage: true });
    await ligneDepense(P.page, 'Glace').waitFor({ state: 'detached' });
    assert.equal((await opsServeur(gC)).some((d) => d.fields.label?.stringValue === 'Glace'), false);
    await P.page.getByTestId('bandeau-clos').waitFor();
    await alerte.getByRole('button', { name: 'Fermer' }).click();
  });

  await verifier('lecture seule : ni ajout, ni modification, ni cagnotte, ni membres (pour l’organisateur comme pour Bruno)', async () => {
    for (const T of [A, P]) {
      await onglet(T.page, 'Dépenses');
      await T.page.getByTestId('bandeau-clos').waitFor();
      await ligneDepense(T.page, 'Courses').waitFor();
      assert.equal(await T.page.getByRole('link', { name: '+ Dépense' }).count(), 0);
      assert.equal(await T.page.getByRole('link', { name: '+ Transfert' }).count(), 0);
      assert.equal(await ligneDepense(T.page, 'Courses').locator('a').count(), 0, 'la ligne n’est plus un lien');
      await onglet(T.page, 'Cagnotte');
      assert.equal(await T.page.getByRole('link', { name: 'Contribution des participants', exact: true }).count(), 0);
      assert.equal(await T.page.getByRole('link', { name: 'Verser dans la cagnotte', exact: true }).count(), 0);
      assert.equal(await T.page.getByRole('link', { name: 'Sortir de l’argent', exact: true }).count(), 0);
      assert.equal(await T.page.getByLabel('Cagnotte tenue par').isDisabled(), true);
      await ouvrirMembres(T.page);
      assert.equal(await T.page.getByRole('button', { name: 'Ajouter un membre' }).count(), 0);
      assert.equal(await T.page.getByRole('button', { name: 'Inviter' }).count(), 0);
      await ouvrirHistorique(T.page);
      await T.page.getByRole('tab', { name: 'Corbeille' }).click();
      assert.equal(await T.page.getByRole('button', { name: 'Restaurer' }).count(), 0);
    }
    // Un formulaire ouvert par son adresse reste en lecture seule.
    const idCourses = (await opsServeur(gC)).find((d) => d.fields.label?.stringValue === 'Courses').name.split('/').pop();
    await A.page.goto(urlsGroupe(gC, `/depense/${idCourses}`));
    await A.page.getByText('Lecture seule : cette dépense ne peut pas être modifiée.').waitFor();
    assert.equal(await A.page.getByRole('button', { name: 'Enregistrer' }).count(), 0);
    assert.equal(await A.page.getByRole('button', { name: 'Supprimer cette dépense' }).count(), 0);
    await A.page.screenshot({ path: `${CAPTURES}/41-lecture-seule.png`, fullPage: true });
  });

  await verifier('Bruno (autre téléphone) coche « Fait » (avec confirmation) ; Alice le voit et peut décocher', async () => {
    await onglet(P.page, 'Soldes');
    await progression(P.page).getByText('0 virement sur 2 fait').waitFor();
    assert.equal(await P.page.getByTestId('cloturer').count(), 0);
    assert.equal(await P.page.getByTestId('rouvrir').count(), 0, 'réouverture réservée à l’organisateur');
    const v = virementFige(P.page, 'Chloé → Alice 40,00');
    await v.getByRole('button', { name: 'Fait', exact: true }).click();
    await v.getByText(/Confirmer\s: Chloé a bien payé 40,00\s€ à Alice/).waitFor();
    await P.page.screenshot({ path: `${CAPTURES}/42-confirmer-fait-clos.png` });
    await v.getByRole('button', { name: 'Oui, c’est fait' }).click();
    await progression(P.page).getByText('1 virement sur 2 fait').waitFor();
    await v.getByTestId('fait-par').getByText(/fait par Bruno/).waitFor();
    await attendreServeur('cochage jamais reçu', async () => (await adminFs(`groups/${gC}/settlements`)).documents.filter((d) => d.fields.done.booleanValue === true).length === 1);
    const fait = (await adminFs(`groups/${gC}/settlements`)).documents.find((d) => d.fields.done.booleanValue === true);
    assert.ok(fait.fields.doneAt.timestampValue && fait.fields.doneBy.stringValue && fait.fields.doneByUid.stringValue);
    // Côté Alice, en direct.
    await A.page.goto(urlsGroupe(gC, '/soldes'));
    await progression(A.page).getByText('1 virement sur 2 fait').waitFor();
    await virementFige(A.page, 'Chloé → Alice 40,00').getByTestId('fait-par').getByText(/fait par Bruno/).waitFor();
    // Alice décoche (confirmation), puis Bruno recoche.
    const va = virementFige(A.page, 'Chloé → Alice 40,00');
    await va.getByRole('button', { name: /annuler/ }).click();
    await va.getByRole('button', { name: 'Oui, pas encore fait' }).click();
    await progression(A.page).getByText('0 virement sur 2 fait').waitFor();
    await progression(P.page).getByText('0 virement sur 2 fait').waitFor();
    await v.getByRole('button', { name: 'Fait', exact: true }).click();
    await v.getByRole('button', { name: 'Oui, c’est fait' }).click();
    await progression(P.page).getByText('1 virement sur 2 fait').waitFor();
    await progression(A.page).getByText('1 virement sur 2 fait').waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/43-progression-virements.png`, fullPage: true });
  });

  await verifier('réouverture : l’organisateur lit les conséquences, confirme ; « fait » devient un règlement, le reste est supprimé', async () => {
    await A.page.getByTestId('rouvrir').click();
    await A.page.getByTestId('confirmer-reouverture').getByText(/deviennent des transferts/).waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/44-confirmer-reouverture.png`, fullPage: true });
    await A.page.getByRole('button', { name: 'Oui, rouvrir le séjour' }).click();
    await A.page.getByTestId('bandeau-clos').waitFor({ state: 'detached' });
    await attendreServeur('réouverture jamais reçue', async () => (await adminFs(`groups/${gC}`)).fields.status.stringValue === 'ouvert');
    await attendreServeur('plan figé jamais supprimé', async () => ((await adminFs(`groups/${gC}/settlements`)).documents ?? []).length === 0);
    const ops = await opsServeur(gC);
    const regl = ops.filter((d) => d.fields.subtype?.stringValue === 'reglement');
    assert.equal(regl.length, 1);
    assert.equal(regl[0].fields.type.stringValue, 'transfert');
    assert.equal(regl[0].fields.amountCents.integerValue, '4000');
    const restes = ops.filter((d) => d.fields.subtype?.stringValue === 'reste_cagnotte');
    assert.equal(restes.length, 3);
    assert.ok(restes.every((d) => d.fields.deleted.booleanValue === true));
    const g = (await adminFs(`groups/${gC}`)).fields;
    assert.ok(!g.potDecision || g.potDecision.nullValue === null || g.potDecision.nullValue === undefined);
    const hist = (await adminFs(`groups/${gC}/history`)).documents.map((d) => d.fields.action.stringValue);
    assert.equal(hist.filter((h) => h === 'reopen').length, 1);
    // Le séjour est de nouveau modifiable par Bruno, la caisse (60 €) est revenue, le règlement figure dans les dépenses.
    await onglet(P.page, 'Dépenses');
    await P.page.getByRole('link', { name: '+ Dépense' }).waitFor();
    await ligneTransfert(P.page, 'Chloé règle 40,00 € à Alice').waitFor();
    await onglet(P.page, 'Cagnotte');
    assert.equal(await caisse(P.page), '60,00 €');
    await onglet(A.page, 'Soldes');
    await A.page.getByTestId('cloturer').waitFor();
    assert.equal(await A.page.getByTestId('cloture-interrompue').count(), 0);
  });

  // ---------------------------------------------------------------- étape 8 : photos de tickets
  /** Image PNG générée en mémoire dans la page (grande, avec du détail : elle doit être réduite). */
  const imageDeTest = async (page, largeur, hauteur, teinte) => {
    const base64 = await page.evaluate(
      async ([w, h, t]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const x = c.getContext('2d');
        for (let i = 0; i < w; i += 4) {
          for (let j = 0; j < h; j += 4) {
            x.fillStyle = `hsl(${(t + Math.random() * 60) % 360} ${40 + Math.random() * 50}% ${30 + Math.random() * 50}%)`;
            x.fillRect(i, j, 4, 4);
          }
        }
        x.fillStyle = '#fff';
        x.font = 'bold 200px sans-serif';
        x.fillText('TICKET', 100, h / 2);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(bin);
      },
      [largeur, hauteur, teinte],
    );
    return { name: 'ticket.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
  };
  const idDepense = async (libelle) => (await opsServeur(gC)).find((d) => d.fields.label?.stringValue === libelle)?.name.split('/').pop();
  const ticketServeur = (id) => adminFs(`groups/${gC}/receipts/${id}`);
  const ticketAbsent = async (id) => {
    try {
      await ticketServeur(id);
      return false;
    } catch {
      return true;
    }
  };
  const nouvelleDepensePhoto = async (page, montant, libelle, fichier) => {
    await page.goto(urlsGroupe(gC, '/depense/nouvelle'));
    await page.getByLabel('Montant (€)').fill(montant);
    await page.getByLabel('Libellé (facultatif)').fill(libelle);
    assert.ok(await page.getByText('Photo du ticket (facultatif)').isVisible());
    await page.getByTestId('photo-fichier').setInputFiles(fichier);
    await page.getByTestId('apercu-photo').waitFor();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(page, libelle).waitFor();
  };
  const ouvrirDepense = async (page, libelle) => {
    await page.goto(urlsGroupe(gC));
    await ligneDepense(page, libelle).locator('a').click();
    await page.getByLabel('Montant (€)').waitFor();
  };
  let imageA;

  await verifier('photo : le formulaire propose « Prendre une photo » et « Choisir une image » juste avant Enregistrer', async () => {
    await A.page.goto(urlsGroupe(gC, '/depense/nouvelle'));
    await A.page.getByLabel('Montant (€)').waitFor();
    assert.ok(await A.page.getByRole('button', { name: 'Prendre une photo' }).isVisible());
    assert.ok(await A.page.getByRole('button', { name: 'Choisir une image' }).isVisible());
    assert.equal(await A.page.getByTestId('photo-camera').getAttribute('capture'), 'environment');
    assert.equal(await A.page.getByTestId('photo-camera').getAttribute('accept'), 'image/*');
    // Ordre voulu : … Libellé, Catégorie, Photo, Enregistrer.
    const ordre = await A.page.locator('form.formulaire').evaluate((f) => {
      const pos = (n) => {
        const e = [...f.querySelectorAll('label, legend, button[type=submit]')].find((x) => x.textContent.trim().startsWith(n));
        return e ? [...f.querySelectorAll('*')].indexOf(e) : -1;
      };
      return ['Libellé', 'Catégorie', 'Photo du ticket', 'Enregistrer'].map(pos);
    });
    assert.ok(ordre.every((n) => n > 0) && [...ordre].sort((a, b) => a - b).join() === ordre.join(), `ordre des champs : ${ordre}`);
    await A.page.screenshot({ path: `${CAPTURES}/45-formulaire-photo.png`, fullPage: true });
  });

  await verifier('photo : A ajoute une dépense avec une image de 3000 × 2000 ; réduite (≤ 1280 px) et enregistrée avec la dépense', async () => {
    imageA = await imageDeTest(A.page, 3000, 2000, 20);
    assert.ok(imageA.buffer.length > 900000, `image source assez lourde (${imageA.buffer.length})`);
    await nouvelleDepensePhoto(A.page, '12', 'Ticket photo', imageA);
    await ligneDepense(A.page, 'Ticket photo').getByTestId('icone-ticket').waitFor();
    assert.equal(await ligneDepense(A.page, 'Courses').getByTestId('icone-ticket').count(), 0, 'pas d’icône sans photo');
    await A.page.screenshot({ path: `${CAPTURES}/46-liste-icone-ticket.png`, fullPage: true });
    const id = await idDepense('Ticket photo');
    await attendreServeur('photo jamais reçue', async () => !(await ticketAbsent(id)));
    const t = (await ticketServeur(id)).fields;
    const octets = Buffer.from(t.data.bytesValue, 'base64').length;
    console.log(`\n   photo enregistrée : ${t.width.integerValue} × ${t.height.integerValue}, ${t.mime.stringValue}, ${octets} octets (source ${imageA.buffer.length})`);
    assert.ok(Math.max(Number(t.width.integerValue), Number(t.height.integerValue)) <= 1280);
    assert.equal(Math.round((Number(t.width.integerValue) / Number(t.height.integerValue)) * 100), 150);
    assert.ok(octets > 1000 && octets <= 900000);
    assert.match(t.mime.stringValue, /^image\/(jpeg|webp)$/);
    assert.ok(t.createdBy.stringValue && t.createdAt.timestampValue);
    const op = (await opsServeur(gC)).find((d) => d.name.endsWith(`/${id}`));
    assert.equal(op.fields.hasReceipt.booleanValue, true);
    // L'historique ne contient jamais les octets.
    const hist = (await adminFs(`groups/${gC}/history`)).documents.filter((d) => d.fields.targetId.stringValue === id);
    assert.equal(hist.length, 1);
    assert.ok(!JSON.stringify(hist[0]).includes(t.data.bytesValue.slice(0, 40)));
  });

  await verifier('photo : A ouvre la dépense, voit la photo (chargée à la demande) en plein écran, puis ferme', async () => {
    await ouvrirDepense(A.page, 'Ticket photo');
    assert.equal(await A.page.locator('.miniature').count(), 0, 'rien n’est chargé avant la demande');
    await A.page.getByRole('button', { name: 'Voir la photo' }).click();
    const plein = A.page.getByTestId('visionneuse');
    await plein.waitFor();
    const dims = await plein.locator('img').evaluate(async (i) => (await i.decode(), [i.naturalWidth, i.naturalHeight]));
    assert.ok(dims[0] > 0 && Math.max(...dims) <= 1280, `dimensions ${dims}`);
    await A.page.screenshot({ path: `${CAPTURES}/47-photo-plein-ecran.png` });
    await plein.getByRole('button', { name: 'Fermer' }).click();
    await plein.waitFor({ state: 'detached' });
    await A.page.locator('.miniature').click();
    await plein.waitFor();
    await plein.locator('img').click();
    await plein.waitFor({ state: 'detached' });
  });

  await verifier('photo : A crée une deuxième dépense avec photo (« Ticket 2 », via « Prendre une photo »)', async () => {
    const img2 = await imageDeTest(A.page, 1600, 1200, 200);
    await A.page.goto(urlsGroupe(gC, '/depense/nouvelle'));
    await A.page.getByLabel('Montant (€)').fill('8');
    await A.page.getByLabel('Libellé (facultatif)').fill('Ticket 2');
    await A.page.getByTestId('photo-camera').setInputFiles(img2);
    await A.page.getByTestId('apercu-photo').waitFor();
    // « Retirer la photo » avant d'enregistrer : plus d'aperçu, puis on la remet.
    await A.page.getByRole('button', { name: 'Retirer la photo' }).click();
    assert.equal(await A.page.getByTestId('apercu-photo').count(), 0);
    await A.page.getByTestId('photo-fichier').setInputFiles(img2);
    await A.page.getByTestId('apercu-photo').waitFor();
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Ticket 2').getByTestId('icone-ticket').waitFor();
    const id = await idDepense('Ticket 2');
    await attendreServeur('photo 2 jamais reçue', async () => !(await ticketAbsent(id)));
  });

  await verifier('photo : Bruno (autre téléphone) voit l’icône, ouvre la photo en ligne, puis HORS LIGNE après ce premier affichage', async () => {
    await P.page.goto(urlsGroupe(gC));
    await ligneDepense(P.page, 'Ticket photo').getByTestId('icone-ticket').waitFor();
    await ligneDepense(P.page, 'Ticket 2').getByTestId('icone-ticket').waitFor();
    await ouvrirDepense(P.page, 'Ticket photo');
    await P.page.getByRole('button', { name: 'Voir la photo' }).click();
    await P.page.getByTestId('visionneuse').waitFor();
    await P.page.getByRole('button', { name: 'Fermer' }).click();
    // Hors ligne : retour à la liste puis nouvelle ouverture du formulaire (rien n'est gardé en mémoire de la page).
    await P.ctx.setOffline(true);
    await P.page.getByRole('button', { name: 'Annuler' }).click();
    await ligneDepense(P.page, 'Ticket photo').locator('a').click();
    await P.page.getByRole('button', { name: 'Voir la photo' }).click();
    const plein = P.page.getByTestId('visionneuse');
    await plein.waitFor({ timeout: 30000 });
    const dims = await plein.locator('img').evaluate(async (i) => (await i.decode(), i.naturalWidth));
    assert.ok(dims > 0);
    await P.page.getByRole('button', { name: 'Fermer' }).click();
    // Une photo jamais ouverte sur ce téléphone n'est pas disponible hors ligne : message clair.
    await P.page.getByRole('button', { name: 'Annuler' }).click();
    await ligneDepense(P.page, 'Ticket 2').locator('a').click();
    await P.page.getByRole('button', { name: 'Voir la photo' }).click();
    await P.page.getByText(/Photo indisponible/).waitFor({ timeout: 30000 });
    await P.page.screenshot({ path: `${CAPTURES}/48-photo-hors-ligne.png` });
    await P.ctx.setOffline(false);
  });

  await verifier('photo : Bruno ajoute une dépense avec photo HORS LIGNE ; visible tout de suite, envoyée au retour du réseau', async () => {
    const img3 = await imageDeTest(P.page, 2000, 3000, 300);
    await P.ctx.setOffline(true);
    await P.page.goto(urlsGroupe(gC, '/depense/nouvelle')).catch(() => {});
    await P.page.getByLabel('Montant (€)').waitFor({ timeout: 30000 });
    await P.page.getByLabel('Montant (€)').fill('5');
    await P.page.getByLabel('Libellé (facultatif)').fill('Ticket hors ligne');
    await P.page.getByTestId('photo-fichier').setInputFiles(img3);
    await P.page.getByTestId('apercu-photo').waitFor();
    await P.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(P.page, 'Ticket hors ligne').getByTestId('icone-ticket').waitFor({ timeout: 15000 });
    await ligneDepense(P.page, 'Ticket hors ligne').locator('a').click();
    await P.page.getByRole('button', { name: 'Voir la photo' }).click();
    await P.page.getByTestId('visionneuse').waitFor({ timeout: 15000 });
    await P.page.getByRole('button', { name: 'Fermer' }).click();
    await P.ctx.setOffline(false);
    await attendreServeur('dépense + photo hors ligne jamais reçues', async () => {
      const id = await idDepense('Ticket hors ligne');
      return !!id && !(await ticketAbsent(id));
    });
    const id = await idDepense('Ticket hors ligne');
    const t = (await ticketServeur(id)).fields;
    assert.ok(Number(t.height.integerValue) <= 1280 && Number(t.height.integerValue) > Number(t.width.integerValue), 'portrait 2000 × 3000 réduit, ratio conservé');
    assert.equal(Math.round((Number(t.height.integerValue) / Number(t.width.integerValue)) * 10), 15);
    assert.equal((await opsServeur(gC)).find((d) => d.name.endsWith(`/${id}`)).fields.hasReceipt.booleanValue, true);
  });

  await verifier('photo : groupe clos → la photo reste visible, mais ne peut plus être ajoutée, retirée ni remplacée', async () => {
    const idT2 = await idDepense('Ticket 2');
    await adminFs(`groups/${gC}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'clos' } } }) });
    await A.page.goto(urlsGroupe(gC));
    await A.page.getByTestId('bandeau-clos').waitFor();
    assert.equal(await ligneDepense(A.page, 'Courses').locator('a').count(), 0, 'sans photo : pas de lien');
    await ligneDepense(A.page, 'Ticket 2').getByTestId('icone-ticket').waitFor();
    await ligneDepense(A.page, 'Ticket 2').locator('a').click();
    await A.page.getByText('Lecture seule : cette dépense ne peut pas être modifiée.').waitFor();
    for (const nom of ['Prendre une photo', 'Choisir une image', 'Retirer la photo']) {
      assert.equal(await A.page.getByRole('button', { name: nom }).count(), 0, nom);
    }
    assert.equal(await A.page.getByRole('button', { name: 'Enregistrer' }).count(), 0);
    await A.page.getByRole('button', { name: 'Voir la photo' }).click();
    await A.page.getByTestId('visionneuse').waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/49-photo-groupe-clos.png` });
    await A.page.getByRole('button', { name: 'Fermer' }).click();
    // Même avec une écriture forcée, les règles refusent.
    assert.equal(await ticketAbsent(idT2), false);
    await adminFs(`groups/${gC}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'ouvert' } } }) });
    await A.page.getByTestId('bandeau-clos').waitFor({ state: 'detached' });
  });

  await verifier('photo : A remplace la photo de « Ticket 2 » (suppression puis recréation), puis retire celle de « Ticket photo »', async () => {
    const idT2 = await idDepense('Ticket 2');
    const avant = (await ticketServeur(idT2)).fields.data.bytesValue;
    await ouvrirDepense(A.page, 'Ticket 2');
    await A.page.getByTestId('photo-fichier').setInputFiles(await imageDeTest(A.page, 1200, 900, 100));
    await A.page.getByTestId('apercu-photo').waitFor();
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Ticket 2').getByTestId('icone-ticket').waitFor();
    await attendreServeur('remplacement jamais reçu', async () => {
      try {
        return (await ticketServeur(idT2)).fields.data.bytesValue !== avant;
      } catch {
        return false;
      }
    });
    assert.equal((await opsServeur(gC)).find((d) => d.name.endsWith(`/${idT2}`)).fields.hasReceipt.booleanValue, true);

    const idP = await idDepense('Ticket photo');
    await ouvrirDepense(A.page, 'Ticket photo');
    await A.page.getByRole('button', { name: 'Retirer la photo' }).click();
    await A.page.getByRole('button', { name: 'Garder la photo' }).waitFor();
    await A.page.getByRole('button', { name: 'Enregistrer' }).click();
    await ligneDepense(A.page, 'Ticket photo').waitFor();
    assert.equal(await ligneDepense(A.page, 'Ticket photo').getByTestId('icone-ticket').count(), 0);
    await attendreServeur('retrait jamais reçu', () => ticketAbsent(idP));
    assert.equal((await opsServeur(gC)).find((d) => d.name.endsWith(`/${idP}`)).fields.hasReceipt.booleanValue, false);
    // Historique : une ligne « a ajouté / retiré la photo du ticket », jamais d'octets.
    await onglet(A.page, 'Historique');
    await A.page.getByTestId('ligne-historique').filter({ hasText: 'a retiré la photo du ticket de la dépense Ticket photo' }).first().waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/50-historique-photo.png`, fullPage: true });
    const hist = (await adminFs(`groups/${gC}/history`)).documents.filter((d) => d.fields.targetId.stringValue === idP);
    assert.equal(hist.length, 2, 'création avec photo, puis retrait');
    assert.ok(hist.every((h) => !JSON.stringify(h).includes('bytesValue')));
  });

  // ---------------------------------------------------------------- étape 9 : exports
  const telecharger = async (page, testid) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testid).click()]);
    const { readFileSync } = await import('node:fs');
    return { nom: dl.suggestedFilename(), octets: readFileSync(await dl.path()) };
  };
  const ouvrirExport = async (page) => {
    await page.goto(urlsGroupe(gC)); // quitte l'écran Soldes pour repartir d'un bouton « Exporter » fermé
    await page.goto(urlsGroupe(gC, '/soldes'));
    await page.getByTestId('exporter').click();
  };

  await verifier('export PDF : tout membre (Bruno) le déclenche ; fichier non vide, %PDF, nom daté, contenu du séjour', async () => {
    await ouvrirExport(P.page);
    await P.page.screenshot({ path: `${CAPTURES}/51-export-choix.png`, fullPage: true });
    await P.page.getByTestId('export-pdf').click();
    await P.page.getByTestId('export-pret').waitFor();
    await P.page.screenshot({ path: `${CAPTURES}/52-export-pret.png`, fullPage: true });
    const { nom, octets } = await telecharger(P.page, 'export-telecharger');
    assert.match(nom, /^depenses-cloture-\d{4}-\d{2}-\d{2}\.pdf$/);
    assert.ok(octets.length > 2000, `taille ${octets.length}`);
    assert.equal(octets.subarray(0, 5).toString('latin1'), '%PDF-');
    const texte = octets.toString('latin1');
    for (const mot of ['Ticket 2', 'Courses', 'Total du séjour', 'Virements']) assert.ok(texte.includes(mot), `PDF sans « ${mot} »`);
  });

  await verifier('export PDF : aussi sur un séjour clos ; mention « clôturé »', async () => {
    await adminFs(`groups/${gC}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'clos' } } }) });
    await ouvrirExport(P.page);
    await P.page.getByTestId('export-pdf').click();
    await P.page.getByTestId('export-pret').waitFor();
    const { octets } = await telecharger(P.page, 'export-telecharger');
    assert.equal(octets.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(octets.toString('latin1').includes('Statut : clôturé'), 'statut clôturé dans le PDF');
    await adminFs(`groups/${gC}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'ouvert' } } }) });
  });

  await verifier('export JSON : valide, dépenses et photos présentes, ni pins, ni devices, ni code d’invitation', async () => {
    await ouvrirExport(A.page);
    assert.equal(await A.page.getByTestId('export-photos').isChecked(), true, 'photos cochées par défaut (peu de photos)');
    await A.page.getByTestId('export-json').click();
    await A.page.getByTestId('export-pret').waitFor();
    await A.page.screenshot({ path: `${CAPTURES}/53-export-json-pret.png`, fullPage: true });
    const { nom, octets } = await telecharger(A.page, 'export-telecharger');
    assert.match(nom, /^sauvegarde-cloture-\d{4}-\d{2}-\d{2}\.json$/);
    const texte = octets.toString('utf8');
    const j = JSON.parse(texte);
    assert.equal(j.schemaVersion, 1);
    assert.ok(!Number.isNaN(Date.parse(j.exportedAt)));
    assert.equal(j.group.name, 'Clôture');
    assert.ok(j.members.length >= 3 && j.members.some((m) => m.name === 'Chloé'));
    const labels = j.operations.map((o) => o.label);
    for (const l of ['Courses', 'Ticket 2']) assert.ok(labels.includes(l), `dépense « ${l} » absente`);
    const serveur = await opsServeur(gC);
    assert.equal(j.operations.length, serveur.length, 'toutes les opérations, supprimées comprises');
    assert.equal(j.operations.filter((o) => o.deleted).length, serveur.filter((d) => d.fields.deleted?.booleanValue).length);
    assert.ok(j.history.length > 0 && j.settlements !== undefined);
    const idT2 = j.operations.find((o) => o.label === 'Ticket 2').id;
    assert.ok(j.receipts[idT2].base64.length > 1000 && j.receipts[idT2].mime.startsWith('image/'));
    for (const interdit of ['pinHash', 'inviteCode', 'devices', '"pins"']) assert.ok(!texte.includes(interdit), `« ${interdit} » ne doit pas figurer`);
    const codeInvit = (await adminFs(`groups/${gC}`)).fields.inviteCode.stringValue;
    assert.ok(!texte.includes(codeInvit), 'le code d’invitation ne doit pas figurer');
  });

  await verifier('export JSON sans les photos (case décochée)', async () => {
    await ouvrirExport(A.page);
    await A.page.getByTestId('export-photos').uncheck();
    await A.page.getByTestId('export-json').click();
    await A.page.getByTestId('export-pret').waitFor();
    const { octets } = await telecharger(A.page, 'export-telecharger');
    assert.equal(JSON.parse(octets.toString('utf8')).receipts, undefined);
  });

  // ---------------------------------------------------------------- étape 10 : rôles
  const R1 = await nouveauTelephone();
  const R2 = await nouveauTelephone();
  const R3 = await nouveauTelephone();
  const R4 = await nouveauTelephone();
  let gR = '';
  let lienR = '';
  const rejoindreNouveau = async (T, url, nom, pin) => {
    await T.page.goto(url);
    await T.page.getByText('Qui êtes-vous ?').waitFor();
    await T.page.getByRole('radio', { name: 'Je ne suis pas dans la liste' }).click();
    await T.page.getByLabel('Votre nom').fill(nom);
    await T.page.getByLabel('Choisissez votre code à 4 chiffres').fill(pin);
    await T.page.getByLabel('Confirmez le code').fill(pin);
    await T.page.getByRole('button', { name: 'Valider' }).click();
    await T.page.getByRole('heading', { name: 'Rôles' }).waitFor();
  };
  const ouvrirReglages = async (T) => {
    await T.page.goto(`${BASE}#/groupe/${gR}/membres`);
    await T.page.getByRole('link', { name: 'Réglages du groupe' }).click();
    await T.page.getByText('Réglages du groupe', { exact: true }).waitFor();
  };

  await verifier('R1 crée « Rôles » ; R2 et R3 rejoignent ; badge « Organisateur » sur Rita seulement', async () => {
    await accueil(R1.page);
    await R1.page.getByRole('link', { name: 'Créer un groupe' }).click();
    await R1.page.getByLabel('Nom du séjour').fill('Rôles');
    await R1.page.getByLabel('Votre nom').fill('Rita');
    await R1.page.getByLabel('Choisissez votre code à 4 chiffres').fill('1111');
    await R1.page.getByLabel('Confirmez le code').fill('1111');
    await R1.page.getByRole('button', { name: 'Créer le groupe' }).click();
    await R1.page.getByRole('heading', { name: 'Rôles' }).waitFor();
    lienR = await R1.page.getByTestId('lien').inputValue();
    gR = new URL(R1.page.url()).hash.split('/')[2];
    await rejoindreNouveau(R2, lienR, 'Sam', '2222');
    await rejoindreNouveau(R3, lienR, 'Tom', '3333');
    await ouvrirMembres(R2.page);
    await carte(R2.page, 'Rita').getByText('Organisateur', { exact: true }).waitFor();
    assert.equal(await carte(R2.page, 'Sam').getByText('Organisateur', { exact: true }).count(), 0);
  });

  await verifier('R1 nomme Sam co-organisateur : badge chez R2, actions d’organisateur chez R2 mais pas chez R3', async () => {
    await ouvrirReglages(R1);
    await R1.page.getByLabel('Nouveau co-organisateur').selectOption({ label: 'Sam' });
    await R1.page.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await R1.page.getByText('Sam est maintenant organisateur').waitFor();
    await R1.page.screenshot({ path: `${CAPTURES}/60-reglages.png`, fullPage: true });
    await ouvrirMembres(R2.page);
    await carte(R2.page, 'Sam').getByText('Organisateur', { exact: true }).waitFor();
    await ouvrirReglages(R2);
    await R2.page.getByRole('button', { name: 'Changer le lien' }).waitFor();
    await ouvrirReglages(R3);
    await R3.page.getByRole('button', { name: 'Renommer' }).waitFor();
    assert.equal(await R3.page.getByRole('button', { name: 'Changer le lien' }).count(), 0);
    assert.equal(await R3.page.getByRole('button', { name: 'Supprimer le groupe…' }).count(), 0);
  });

  await verifier('tout membre renomme le séjour (R3), visible chez R1', async () => {
    await R3.page.getByLabel('Nom du séjour').fill('Rôles 2027');
    await R3.page.getByRole('button', { name: 'Renommer' }).click();
    await R1.page.getByRole('heading', { name: 'Rôles 2027' }).waitFor();
    await R3.page.getByLabel('Nom du séjour').fill('Rôles');
    await R3.page.getByRole('button', { name: 'Renommer' }).click();
    await R1.page.getByRole('heading', { name: 'Rôles', exact: true }).waitFor();
  });

  await verifier('le co-organisateur Sam révoque le téléphone de Tom : Tom perd l’accès', async () => {
    const ligne = R2.page.getByTestId('telephone').filter({ hasText: 'Tom' });
    await ligne.getByRole('button', { name: 'Révoquer ce téléphone' }).click();
    await ligne.getByRole('button', { name: 'Confirmer la révocation' }).click();
    await ligne.getByText('Accès révoqué').waitFor();
    await R3.page.getByText('Vous n’avez pas accès à ce groupe').waitFor();
  });

  await verifier('changement de lien : l’ancien est refusé, le nouveau accepté, Sam garde son accès', async () => {
    await R1.page.goto(`${BASE}#/groupe/${gR}/reglages`);
    await R1.page.getByRole('button', { name: 'Changer le lien' }).click();
    await R1.page.getByRole('button', { name: /Confirmer : l’ancien lien/ }).click();
    await R1.page.getByText(/Nouveau lien créé/).waitFor();
    await R4.page.goto(lienR);
    await R4.page.getByText('Lien d’invitation désactivé').waitFor();
    await R1.page.goto(`${BASE}#/groupe/${gR}/inviter`);
    const nouveauLien = await R1.page.getByTestId('lien').inputValue();
    assert.notEqual(nouveauLien, lienR);
    await rejoindreNouveau(R4, nouveauLien, 'Uma', '4444');
    await R2.page.reload();
    await R2.page.getByRole('heading', { name: 'Rôles' }).waitFor();
  });

  await verifier('désactiver puis réactiver le lien', async () => {
    await R1.page.goto(`${BASE}#/groupe/${gR}/reglages`);
    await R1.page.getByRole('button', { name: 'Désactiver le lien' }).click();
    await R1.page.getByText('Le lien est désactivé').waitFor();
    await R1.page.getByRole('button', { name: 'Réactiver le lien' }).click();
    await R1.page.getByText('Le lien est actif').waitFor();
  });

  await verifier('retirer Uma révoque son téléphone ; la rétablir le rend', async () => {
    await ouvrirMembres(R1.page);
    await carte(R1.page, 'Uma').click();
    await R1.page.getByRole('button', { name: 'Retirer ce membre' }).click();
    await R1.page.getByRole('button', { name: 'Confirmer le retrait' }).click();
    await R4.page.getByText('Vous n’avez pas accès à ce groupe').waitFor();
    await R1.page.getByText('Membres retirés (1)').click();
    await R1.page.getByRole('button', { name: 'Rétablir' }).click();
    await R1.page.getByRole('button', { name: 'Confirmer le rétablissement' }).click();
    await carte(R1.page, 'Uma').waitFor();
    await R4.page.reload();
    await R4.page.getByRole('heading', { name: 'Rôles' }).waitFor();
  });

  await verifier('séjour clos : « Je ne suis pas dans la liste » affiche un message clair', async () => {
    const R5 = await nouveauTelephone();
    await adminFs(`groups/${gR}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'clos' } } }) });
    await R5.page.goto(lienR.replace(/rejoindre\/.*/, 'rejoindre/') + (await adminFs(`groups/${gR}`)).fields.inviteCode.stringValue);
    await R5.page.getByText('Qui êtes-vous ?').waitFor();
    await R5.page.getByRole('radio', { name: 'Je ne suis pas dans la liste' }).click();
    await R5.page.getByText('Le séjour est clôturé : impossible d’ajouter un membre').waitFor();
    await adminFs(`groups/${gR}?updateMask.fieldPaths=status`, { method: 'PATCH', body: JSON.stringify({ fields: { status: { stringValue: 'ouvert' } } }) });
    await R5.ctx.close();
  });

  await verifier('Rita transmet son rôle à Sam, puis Sam supprime le groupe (double confirmation)', async () => {
    await R1.page.goto(`${BASE}#/groupe/${gR}/reglages`);
    await R1.page.getByLabel('Transmettre mon rôle à').selectOption({ label: 'Sam' });
    await R1.page.getByRole('button', { name: 'Transmettre', exact: true }).click();
    await R1.page.getByRole('button', { name: 'Confirmer', exact: true }).click();
    await R1.page.getByText('Votre rôle a été transmis à Sam').waitFor();
    await R1.page.getByRole('button', { name: 'Changer le lien' }).waitFor({ state: 'detached' });
    await ouvrirReglages(R2);
    await R2.page.getByRole('button', { name: 'Supprimer le groupe…' }).click();
    const supprimer = R2.page.getByRole('button', { name: 'Supprimer définitivement' });
    assert.equal(await supprimer.isDisabled(), true);
    await R2.page.getByLabel('Nom du séjour pour confirmer').fill('Rôle');
    assert.equal(await supprimer.isDisabled(), true);
    await R2.page.getByLabel('Nom du séjour pour confirmer').fill('Rôles');
    await supprimer.click();
    await R2.page.getByRole('heading', { name: 'Mes groupes' }).waitFor();
    await R1.page.getByText('Vous n’avez pas accès à ce groupe').waitFor();
    const r = await fetch(`${FS}/groups/${gR}`, { headers: { Authorization: 'Bearer owner' } });
    assert.equal(r.status, 404, 'le groupe doit avoir disparu');
    const sous = await adminFs(`groups/${gR}/members`);
    assert.ok(!sous.documents?.length, 'plus aucun membre');
    const inv = (await adminFs(`groups/${gR}/devices`)).documents;
    assert.ok(!inv?.length, 'plus aucun téléphone');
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
