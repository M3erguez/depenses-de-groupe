import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { collection, orderBy, query } from 'firebase/firestore';
import { db, uid } from '../data/firebase';
import { formaterCode } from '../data/codes';
import { copier, libellePart, lienPour, partagerOuCopier, useDocument, useRequete } from './outils';

interface GroupeDoc {
  name: string;
  inviteCode: string;
  organizers: string[];
}
interface Membre {
  name: string;
  weightCenti: number;
  removed: boolean;
  order: number;
}

function Inviter({ nom, code, fermer }: { nom: string; code: string; fermer: () => void }) {
  const lien = lienPour(code);
  const [message, setMessage] = useState<string | null>(null);
  const partager = async () => {
    const r = await partagerOuCopier('Dépenses de groupe', `Rejoignez « ${nom} » :`, lien);
    if (r === 'copie') setMessage('Lien copié');
    if (r === 'echec') setMessage('Copie impossible : sélectionnez le lien ci-dessus');
  };
  return (
    <div class="carte inviter" role="dialog" aria-label="Inviter">
      <p>Envoyez ce lien aux membres du groupe :</p>
      <input class="lien-invitation" readOnly value={lien} onFocus={(e) => e.currentTarget.select()} data-testid="lien" />
      <button class="bouton" type="button" onClick={partager}>
        Partager le lien
      </button>
      <p class="discret">Ou donnez le code d’invitation :</p>
      <p class="code-invitation" data-testid="code">
        {formaterCode(code)}
      </p>
      <button
        class="bouton secondaire"
        type="button"
        onClick={async () => setMessage((await copier(formaterCode(code))) ? 'Code copié' : 'Copie impossible')}
      >
        Copier le code
      </button>
      {message && <p class="info" role="status">{message}</p>}
      <button class="lien-bouton" type="button" onClick={fermer}>
        Fermer
      </button>
    </div>
  );
}

/** `#/groupe/:g` (et `#/groupe/:g/inviter`) : écran minimal du groupe. */
export function Groupe({ params, inviter = false }: { params: { g: string }; inviter?: boolean }) {
  const g = params.g;
  const [, naviguer] = useLocation();
  const u = uid.value;
  const groupe = useDocument<GroupeDoc>(`groups/${g}`);
  const telephone = useDocument<{ memberId: string | null }>(u ? `groups/${g}/devices/${u}` : null);
  const membres = useRequete<Membre>(u ? `membres-${g}` : null, () =>
    query(collection(db!, 'groups', g, 'members'), orderBy('order')),
  );
  const [ouvert, setOuvert] = useState(inviter);

  const sansNom = !!telephone.data && !telephone.enAttente && telephone.data.memberId == null;
  useEffect(() => {
    if (sansNom) naviguer(`/groupe/${g}/nom`, { replace: true });
  }, [sansNom]);

  if (groupe.refuse || telephone.data === null) {
    return (
      <main class="page">
        <p class="erreur">Vous n’avez pas accès à ce groupe</p>
        <a class="bouton secondaire" href="#/">Mes groupes</a>
      </main>
    );
  }
  const gd = groupe.data;
  const moi = telephone.data?.memberId ?? null;
  const liste = (membres.data ?? []).filter((m) => !m.removed);

  return (
    <main class="page">
      <a class="retour" href="#/">‹ Mes groupes</a>
      <h1>{gd?.name ?? '…'}</h1>

      {gd && ouvert && <Inviter nom={gd.name} code={gd.inviteCode} fermer={() => setOuvert(false)} />}

      <ul class="liste" aria-label="Membres">
        {liste.map((m) => (
          <li key={m.id} class="carte membre">
            <span>
              {m.name}
              {m.id === moi && <span class="discret"> (moi)</span>}
              {gd?.organizers.includes(m.id) && <span class="discret"> · organisateur</span>}
            </span>
            {m.weightCenti !== 100 && <span class="discret">{libellePart(m.weightCenti)}</span>}
          </li>
        ))}
      </ul>

      <a class="bouton secondaire" href={`#/groupe/${g}/membres`}>
        Gérer les membres
      </a>

      {gd && !ouvert && (
        <button class="bouton" type="button" onClick={() => setOuvert(true)}>
          Inviter
        </button>
      )}
    </main>
  );
}
