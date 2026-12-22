# `lib_pdf_generator` — Librairie unifiée Convertigo 8.4 (BE + FE NGX)

Librairie Convertigo 8.4 autonome, **100 % stateless**, combinant :

- **Backend Java pur** (`libs/` + `fonts/` + `js/pdf_engine.js`) : validation de balises `{cle}`, sanitisation HTML JSoup (liste blanche), assemblage XHTML 1.0 Strict avec `@page` CSS et génération **PDF A4 vectoriel** via **OpenHTMLtoPDF 1.1.x** (natif **PDFBox 3**) + rendu vectoriel SVG **JSVG** (zéro LibreOffice, zéro dépendance OS, zéro conflit Batik/OSGi).
- **Frontend NGX** (3 Shared Components prêts au drag & drop dans la palette Convertigo Studio) :
  1. `pdf_template_editor` — Éditeur split-screen complet (`HugeRTE` via `lib_ExtendedComponents_ui_ngx.tinyMce`, palette dynamique de balises avec insertion au curseur, sous-onglets En-tête/Pied et Mise en page A4, validation temps réel, options de verrouillage).
  2. `pdf_a4_preview` — Visionneuse A4 paginée temps réel (`794 × 1123 px` à 96 DPI), réutilisable seule dans les workflows sans charger HugeRTE.
  3. `pdf_preview_modal` — Modale plein écran d'aperçu, impression et téléchargement du PDF Base64 (nettoyage automatique des `Blob URL`).
- **Page `Demo`** : bac à sable interactif au démarrage du projet (avenant multi-pages préchargé, 2 profils Femme/Homme, aperçu autonome et onglet Snippet).

---

## 1. Intégration en 5 minutes dans une application Convertigo

### Étape 1 — Référencer la librairie
Dans votre projet métier (`mon_appli_be` et/ou `mon_appli_fe`), ajoutez une `ProjectSchemaReference` vers `lib_pdf_generator` :

```yaml
↓lib_pdf_generator_ref [references.ProjectSchemaReference]:
  projectName: lib_pdf_generator=https://votre-git/lib_pdf_generator.git:branch=main
```

### Étape 2 — Déposer un composant dans une page NGX
Les 3 composants apparaissent automatiquement dans la palette Convertigo Studio :
- **`pdf_template_editor`** (écran Backoffice d'édition de modèles)
- **`pdf_a4_preview`** (écran workflow de prévisualisation rapide)
- **`pdf_preview_modal`** (ouverture directe d'un PDF Base64 retourné par votre backend)

### Étape 3 — Fournir les contrats JSON (`@Input` / `@Output`)

#### `templateModel` (persisté dans votre propre table SQL)
```json
{
  "bodyHtml": "<h1>AVENANT AU CONTRAT</h1><p>Entre l'organisme et {civilite_nom}, salarié{accord_e}...</p>",
  "headerHtml": "",
  "footerHtml": "<span>ACOSS – Urssaf Caisse nationale — Réf. {reference}</span>",
  "pageConfig": {
    "format": "A4",
    "orientation": "portrait",
    "marginTopMm": 16,
    "marginBottomMm": 15,
    "marginLeftMm": 18,
    "marginRightMm": 18,
    "fontFamily": "Carlito",
    "fontSizePt": 9.5,
    "lineHeight": 1.38,
    "headingColor": "#1A428A",
    "showLogo": true,
    "logoDataUri": "data:image/svg+xml;base64,...",
    "orgLine1": "ACOSS – Urssaf Caisse nationale",
    "orgLine2": "DRH / DRS",
    "showAgentBox": true,
    "repeatHeader": true,
    "showPageNumbers": true
  }
}
```

#### `tagCatalog`
```json
[
  {
    "key": "civilite_nom",
    "label": "Civilité + Nom",
    "category": "Agent",
    "description": "Ex : Madame Marie DUPONT ou Monsieur Lucas MARTIN",
    "example": "Madame Marie DUPONT"
  },
  {
    "key": "accord_e",
    "label": "Accord (e)",
    "category": "Accords H/F",
    "description": "Ajoute 'e' au féminin, vide au masculin",
    "example": "e"
  }
]
```

#### Lignes répétées (listes)

Une balise `{liste.champ}` répète la ligne qui la contient pour chaque élément de la liste `liste` de `dataJson` :

```html
<table>
  <thead><tr><th>Désignation</th><th>Quantité</th></tr></thead>
  <tbody><tr><td>{lignes.designation}</td><td>{lignes.quantite}</td></tr></tbody>
</table>
```

```json
{
  "lignes": [
    { "designation": "Ordinateur portable", "quantite": 1 },
    { "designation": "Écran 24 pouces", "quantite": 2 }
  ]
}
```

- **Ce qui est répété** : la ligne de tableau (`<tr>`) ou l'élément de liste (`<li>`) le plus proche, sinon le paragraphe ou le bloc. Les balises simples (`{reference}`) restent utilisables dans la ligne.
- **Liste vide (`[]`)** : la ligne disparaît. Si la liste est absente des données, la ligne est imprimée une fois, vide, et ses balises figurent dans le `missingKeys` de `render_html`.
- **Une ligne utilise une seule liste** et chaque élément est un objet JSON ; sinon la génération est refusée avec un message. Une liste dans une liste n'est pas prise en charge.
- **Catalogue** : déclarez chaque colonne avec sa clé complète, par exemple `lignes.designation`.
- **Limites** : `dataJson` 262 144 caractères ; lignes répétées, environ 4 millions de caractères par zone (corps, en-tête, pied).

#### `editorOptions`
```json
{
  "lockLayout": false,
  "lockHeaderFooter": false,
  "allowPageBreak": true,
  "allowSignatureBlock": true,
  "showSaveButton": true,
  "showRealPdfButton": true,
  "readOnly": false,
  "primaryColor": "#1A428A",
  "pdfSequenceName": "lib_pdf_generator.generate_pdf"
}
```

---

## 2. Séquences Backend (`_c8oProject/sequences/`)

| Séquence | Entrées principales | Sortie JSON |
| :--- | :--- | :--- |
| `lib_pdf_generator.list_available_fonts` | *(aucune)* | `{ fonts: [{ name, family, files[] }] }` |
| `lib_pdf_generator.validate_template` | `bodyHtml`, `headerHtml`, `footerHtml`, `allowedTagsJson` (opt.), `templateJson` (opt.) | `{ valid, usedTags[], unknownTags[], unclosedBraces, warnings[] }` |
| `lib_pdf_generator.render_html` | `templateJson` (ou champs séparés), `dataJson`, `mode` (`data`\|`tags`), `allowedTagsJson` (opt.) | `{ status, xhtmlDocument, bodyMerged, headerMerged, footerMerged, missingKeys[], unknownTags[] }` |
| `lib_pdf_generator.generate_pdf` | `templateJson` (ou champs séparés), `dataJson`, `fileName`, `returnBase64` (`true`), `outputPath` (opt.) | `{ status, fileName, sizeBytes, pageCount, pdfBase64, error }` |
| `lib_pdf_generator._generate_pdf_core` *(Private)* | Identique à `generate_pdf` | Identique — recommandé pour les appels serveur-à-serveur (`SequenceStep`) depuis vos séquences métier authentifiées. |

> **JSON invalide** : si `templateJson`, `pageConfigJson` ou `dataJson` n'est pas un objet JSON valide, `generate_pdf` et `_generate_pdf_core` répondent `status: "error"` avec le nom du paramètre dans `error`, et `render_html` échoue avec le même message. Un paramètre vide ou absent reste accepté.

> **Stockage SQL optionnel** : un script DDL PostgreSQL idempotent de référence est fourni dans [`doc/sql/template_document.sql`](doc/sql/template_document.sql).
> **Authentification** : `generate_pdf` exige une session authentifiée. Pour essayer la page de démonstration sans connexion, définissez le symbole `lpg.authRequired=false` sur votre poste ; ne le faites pas en production.
> **Configuration CORS** : pilotée par le symbole Convertigo `${lpg.corsOrigin=http://localhost:45510#http://localhost:18080}` (à surcharger en production avec vos origines explicites).

---

## 3. Classpath Java & Polices embarquées (Convertigo 8.4.5)

Convertigo Server 8.4.5 embarque déjà **Apache PDFBox 3.0.8**, **FontBox 3.0.8** et **commons-io 2.22.0** dans `dependencies-8.4.5.jar`. Pour éviter tout conflit `NoSuchMethodError` ou OSGi :

- **`libs/`** contient exclusivement les JARs Java 8+ compatibles PDFBox 3 :
  - `openhtmltopdf-core-1.1.117.jar` & `openhtmltopdf-pdfbox-1.1.117.jar` (`io.github.openhtmltopdf`, natif PDFBox 3.0.8)
  - `graphics2d-3.0.1.jar` (`de.rototor.pdfbox`) & `xmpbox-3.0.8.jar`
  - `jsoup-1.17.2.jar` (HTML → XHTML strict + sanitisation XSS)
  - `jsvg-1.7.2.jar` + `lpg-pdf-facade-1.0.1.jar` (rendu vectoriel SVG pur Java sans dépendance Batik/OSGi + désactivation des ligatures OpenType GSUB Carlito pour une extraction texte 100 % fidèle ; sources dans `src/java/`)
- **`fonts/`** embarque les polices TrueType libres (zéro dépendance OS, Windows / Linux / Docker air-gapped) :
  - **Carlito** (`Regular`, `Bold`, `Italic`, `BoldItalic`) — équivalent métrique exact de *Calibri*
  - **Liberation Sans** (`Regular`, `Bold`, `Italic`, `BoldItalic`) — équivalent métrique exact d'*Arial*
  - **Liberation Serif** (`Regular`, `Bold`, `Italic`) — équivalent métrique exact de *Times New Roman*

---

## 4. Sécurité intégrée par défaut

1. **Sanitisation HTML côté serveur (JSoup `Safelist`)** : suppression de `<script>`, `<iframe>`, `<object>`, `<embed>`, attributs `on*`, protocoles `javascript:` et filtrage par liste blanche stricte des propriétés CSS inline.
2. **Échappement XSS systématique** de toutes les valeurs injectées depuis `dataJson`.
3. **Protection SSRF multi-couches** : seules les images `data:image/*;base64,...` sont autorisées ; `FSUriResolver` et `FSStreamFactory` bloquent explicitement `http`, `https`, `file`, `ftp` et `jar`, et le moteur SVG JSVG n'exécute ni scripts ni requêtes réseau.
4. **Protection Path Traversal** : le paramètre optionnel `outputPath` n'accepte que des fichiers `.pdf` canonisés à l'intérieur de `_private/pdf-output` ou `java.io.tmpdir`.
