import { Router, Route, Switch } from 'wouter-preact';
import { useHashLocation } from 'wouter-preact/use-hash-location';
import { Accueil } from './Accueil';
import { BandeauMiseAJour } from './BandeauMiseAJour';
import { Cagnotte, FormCagnotte } from './Cagnotte';
import { Cloture } from './Cloture';
import { ChoisirNom } from './ChoisirNom';
import { Demo } from './Demo';
import { Groupe } from './Groupe';
import { FormDepense } from './FormDepense';
import { FormTransfert } from './FormTransfert';
import { Historique, HistoriqueElement } from './Historique';
import { Membres } from './Membres';
import { NouveauGroupe } from './NouveauGroupe';
import { Reglages } from './Reglages';
import { RejoindreLien, SaisirCode } from './Rejoindre';
import { Soldes } from './Soldes';

export function App() {
  return (
    <Router hook={useHashLocation}>
      <header class="app-entete">
        <span class="app-entete-nom">Dépenses de groupe</span>
      </header>
      <BandeauMiseAJour />
      <Switch>
        <Route path="/" component={Accueil} />
        <Route path="/nouveau" component={NouveauGroupe} />
        <Route path="/rejoindre" component={SaisirCode} />
        <Route path="/rejoindre/:code">{(p) => <RejoindreLien key={p.code} params={p as { code: string }} />}</Route>
        <Route path="/groupe/:g/nom">{(p) => <ChoisirNom key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/inviter">{(p) => <Membres key={p.g} params={p as { g: string }} inviter />}</Route>
        <Route path="/groupe/:g/membres">{(p) => <Membres key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/reglages">{(p) => <Reglages key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/historique/:coll/:id">
          {(p) => <HistoriqueElement key={`${p.g}/${p.coll}/${p.id}`} params={p as { g: string; coll: string; id: string }} />}
        </Route>
        <Route path="/groupe/:g/historique">{(p) => <Historique key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/soldes">{(p) => <Soldes key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/cloture">{(p) => <Cloture key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/cagnotte/:type/:id">
          {(p) => <FormCagnotte key={`${p.g}/${p.type}/${p.id}`} params={p as { g: string; type: string; id: string }} />}
        </Route>
        <Route path="/groupe/:g/cagnotte">{(p) => <Cagnotte key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/groupe/:g/transfert/:id">{(p) => <FormTransfert key={`${p.g}/${p.id}`} params={p as { g: string; id: string }} />}</Route>
        <Route path="/groupe/:g/depense/:id">{(p) => <FormDepense key={`${p.g}/${p.id}`} params={p as { g: string; id: string }} />}</Route>
        <Route path="/groupe/:g">{(p) => <Groupe key={p.g} params={p as { g: string }} />}</Route>
        <Route path="/demo" component={Demo} />
        <Route>
          <Accueil />
        </Route>
      </Switch>
    </Router>
  );
}
