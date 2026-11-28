import { Router, Route, Switch } from 'wouter-preact';
import { useHashLocation } from 'wouter-preact/use-hash-location';
import { Accueil } from './Accueil';
import { BandeauMiseAJour } from './BandeauMiseAJour';

export function App() {
  return (
    <Router hook={useHashLocation}>
      <BandeauMiseAJour />
      <Switch>
        <Route path="/" component={Accueil} />
        <Route>
          <Accueil />
        </Route>
      </Switch>
    </Router>
  );
}
