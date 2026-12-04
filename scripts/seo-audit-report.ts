import 'dotenv/config';
import { ensureDatabaseReady, isDatabaseEnabled } from '../server/db.ts';
import { resolveSiteOrigin } from '../server/googleIndexing.ts';
import { runCatalogSeoAudit } from '../server/seoAudit.ts';

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');

  if (isDatabaseEnabled()) {
    await ensureDatabaseReady().catch(() => false);
  }

  const origin = resolveSiteOrigin();
  const report = await runCatalogSeoAudit(origin);

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== KanoDrama Catalog & Sitemap SEO Audit ===');
    console.log(`Origin             : ${report.origin}`);
    console.log(`Database enabled   : ${report.databaseEnabled}`);
    console.log(
      `Catalog counts     : dbDramas=${report.counts.dbDramas}, dbMovies=${report.counts.dbMovies}, cachedDramas=${report.counts.cachedDramas}, uniqueCandidates=${report.counts.uniqueCandidateDramas}, homeCacheUnique=${report.counts.homeCacheUniqueTitles}`
    );
    console.log(
      `Synopsis/Metadata  : rawDirtyDetected=${report.quality.rawDirtyDescriptionsDetected}, dirtyAfterSanitize=${report.quality.dirtyAfterSanitizeCount}, emptyCleaned=${report.quality.emptyCleanedSynopsisCount}, shortCleaned=${report.quality.shortCleanedSynopsisCount}`
    );
    console.log(
      `Duplicates/Images  : duplicateTitles=${report.quality.duplicateTitleCount}, duplicateCanonicalUrls=${report.quality.duplicateCanonicalUrlCount}, invalidOrMissingPosters=${report.quality.invalidOrMissingPosterCount}`
    );
    console.log(
      `Sitemap validation : valid=${report.sitemapValidation.valid}, staticUrls=${report.sitemapValidation.staticUrls}, detailUrls=${report.sitemapValidation.detailUrls}, missingCaptions=${report.sitemapValidation.missingCaptionCount}, watchLeaks=${report.sitemapValidation.watchUrlLeaks}, queryLeaks=${report.sitemapValidation.queryStringLeaks}, legacyBrandLeaks=${report.sitemapValidation.legacyBrandLeaks}`
    );
    console.log(
      `Sitemap coverage   : activeStatic=${report.sitemapCoverage.activeStaticUrls}, activeDetail=${report.sitemapCoverage.activeDetailUrls}, excludedOrMissing=${report.sitemapCoverage.missingOrFilteredDramaCandidates}`
    );
    console.log(
      `Google Indexing    : configured=${report.googleIndexing.configured}, blocksWatchUrls=${report.googleIndexing.blocksWatchUrls}, counts=${JSON.stringify(report.googleIndexing.counts)}`
    );
    if (report.providerDistribution.length > 0) {
      console.log(
        `Top Providers      : ${report.providerDistribution
          .slice(0, 8)
          .map((p) => `${p.provider}=${p.count}`)
          .join(', ')}`
      );
    }
    if (report.sitemapValidation.errors.length > 0) {
      console.error('Sitemap Validation Errors:', report.sitemapValidation.errors);
    }
  }

  if (!report.sitemapValidation.valid) {
    process.exitCode = 1;
  }
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((err) => {
    console.error('[seo-audit-report CLI] Error:', err);
    process.exit(1);
  });
