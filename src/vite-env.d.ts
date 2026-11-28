/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** « 1 » : se connecter aux émulateurs Firebase (développement uniquement). */
  readonly VITE_USE_EMULATORS?: string;
}
