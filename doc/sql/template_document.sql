-- ============================================================================
-- lib_pdf_generator — Script SQL de référence (optionnel)
-- ============================================================================
-- La librairie lib_pdf_generator est 100 % stateless et n'impose aucune table.
-- Ce script PostgreSQL idempotent fournit un schéma type prêt à l'emploi pour
-- toute application consommatrice (travail_a_distance, demande_badge, COEsprit…)
-- souhaitant persister ses modèles templateModel en base de données.
-- ============================================================================

CREATE TABLE IF NOT EXISTS template_document (
    id                  BIGSERIAL PRIMARY KEY,
    code                VARCHAR(100) NOT NULL UNIQUE,
    libelle             VARCHAR(255) NOT NULL,
    categorie           VARCHAR(100),
    description         TEXT,
    template_model_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    body_html           TEXT NOT NULL DEFAULT '',
    header_html         TEXT NOT NULL DEFAULT '',
    footer_html         TEXT NOT NULL DEFAULT '',
    page_config_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
    version_num         INTEGER NOT NULL DEFAULT 1,
    actif               BOOLEAN NOT NULL DEFAULT TRUE,
    created_by          VARCHAR(120),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by          VARCHAR(120),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_template_document_categorie
    ON template_document (categorie)
    WHERE actif = TRUE;

CREATE INDEX IF NOT EXISTS idx_template_document_model_gin
    ON template_document USING GIN (template_model_json);

COMMENT ON TABLE template_document IS
    'Stockage générique des modèles de documents PDF compatibles avec lib_pdf_generator (contrat templateModel).';
COMMENT ON COLUMN template_document.template_model_json IS
    'Objet JSON complet { bodyHtml, headerHtml, footerHtml, pageConfig } consommé directement par <pdf_template_editor> et lib_pdf_generator.generate_pdf.';
