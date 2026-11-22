/**
 * Le registre des écarts de Portrait64 (tâche 2b.9, ADR 0023, § 4) :
 * tools/portrait64/divergences.json. Chaque correction du perfectionnement y a son nom, sa raison,
 * les calques qu'elle retouche, et les cas qu'elle change, chacun avec sa nouvelle empreinte. Un
 * cas hors du registre doit rendre l'image de Python ; un cas du registre, son empreinte
 * nouvelle, différente de celle de Python : une entrée qui ne change plus rien est périmée.
 */
export interface Registry {
  readonly entries: readonly {
    readonly name: string;
    readonly reason: string;
    /** Calques retouchés : leur fichier, ses SHA-256 avant et après la retouche. */
    readonly layers?: readonly {
      readonly file: string;
      readonly before: string;
      readonly after: string;
    }[];
    /** Cas changés : leur identifiant dans le test de fidélité, et leur nouvelle empreinte. */
    readonly cases: readonly { readonly id: string; readonly sha256: string }[];
  }[];
}

/** Un cas rendu : son identifiant, l'empreinte attendue de Python, celle du compositeur. */
export interface Rendered {
  readonly id: string;
  readonly python: string;
  readonly hash: string;
}

/** Les problèmes d'un lot de cas au regard du registre ; aucun si tout concorde. */
export function checkRegistry(registry: Registry, results: readonly Rendered[]): string[] {
  const declared = new Map<string, { entry: string; sha256: string }>();
  for (const entry of registry.entries) {
    for (const item of entry.cases)
      declared.set(item.id, { entry: entry.name, sha256: item.sha256 });
  }
  const problems: string[] = [];
  for (const { id, python, hash } of results) {
    const change = declared.get(id);
    if (change === undefined) {
      if (hash !== python) problems.push(`${id} : diffère de Python, hors du registre`);
    } else if (hash === python) {
      problems.push(
        `${id} : rend de nouveau l'image de Python, l'écart « ${change.entry} » est périmé`,
      );
    } else if (hash !== change.sha256) {
      problems.push(
        `${id} : n'a ni l'empreinte de Python, ni celle de l'écart « ${change.entry} »`,
      );
    }
  }
  return problems;
}

/** Les cas que nomme le registre sans qu'aucun lot ne les rende. */
export function unknownCases(registry: Registry, ids: ReadonlySet<string>): string[] {
  return registry.entries.flatMap((entry) =>
    entry.cases.filter((item) => !ids.has(item.id)).map((item) => `${entry.name} : ${item.id}`),
  );
}
