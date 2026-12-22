/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VI3_SETTINGS?: boolean;
  readonly VI3_VERSION?: string;
  readonly VI3_REPO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
