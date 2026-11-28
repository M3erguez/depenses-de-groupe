import { Router, Route, Switch } from 'wouter-preact';
import { useHashLocation } from 'wouter-preact/use-hash-location';
import { Accueil } from './Accueil';
import { BandeauMiseAJour } from './BandeauMiseAJour';
import { Demo } from './Demo';

export function App() {
  return (
    <Router hook={useHashLocation}>
      <BandeauMiseAJour />
      <Switch>
        <Route path="/" component={Accueil} />
        <Route path="/demo" component={Demo} />
        <Route>
          <Accueil />
        </Route>
      </Switch>
    </Router>
  );
}
