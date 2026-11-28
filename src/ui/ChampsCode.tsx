interface Props {
  pin: string;
  setPin: (v: string) => void;
  /** Création : deuxième champ de confirmation. */
  creation?: boolean;
  pin2?: string;
  setPin2?: (v: string) => void;
}

const chiffres = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 4);

/** Saisie du code à 4 chiffres (création avec confirmation, ou saisie simple). */
export function ChampsCode({ pin, setPin, creation, pin2 = '', setPin2 }: Props) {
  return (
    <>
      <label>
        {creation ? 'Choisissez votre code à 4 chiffres' : 'Votre code à 4 chiffres'}
        <input
          class="champ-code"
          type="password"
          inputMode="numeric"
          autocomplete="off"
          maxLength={4}
          value={pin}
          onInput={(e) => setPin(chiffres(e.currentTarget.value))}
          name="pin"
        />
        {creation && <span class="discret">Il vous sera demandé une seule fois sur chaque nouveau téléphone.</span>}
      </label>
      {creation && setPin2 && (
        <label>
          Confirmez le code
          <input
            class="champ-code"
            type="password"
            inputMode="numeric"
            autocomplete="off"
            maxLength={4}
            value={pin2}
            onInput={(e) => setPin2(chiffres(e.currentTarget.value))}
            name="pin2"
          />
        </label>
      )}
    </>
  );
}
