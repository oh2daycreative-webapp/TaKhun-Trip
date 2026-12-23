$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$public = Join-Path $root "public"

$required = @(
  "public/index.html",
  "public/foundation-preview.html",
  "public/map.html",
  "public/routes.html",
  "public/route-detail.html",
  "public/places.html",
  "public/place-detail.html",
  "public/trip-planner.html",
  "public/products.html",
  "public/product-detail.html",
  "public/events.html",
  "public/event-detail.html",
  "public/gallery.html",
  "public/favorites.html",
  "public/about.html",
  "public/search.html",
  "public/404.html",
  "public/admin/login.html",
  "public/admin/dashboard.html",
  "public/admin/places.html",
  "public/admin/place-edit.html",
  "public/admin/routes.html",
  "public/admin/products.html",
  "public/admin/events.html",
  "public/admin/reviews.html",
  "public/admin/gallery.html",
  "public/admin/settings.html",
  "public/admin/404.html",
  "public/css/main.css",
  "public/css/components.css",
  "public/css/mobile.css",
  "public/css/admin.css",
  "public/css/admin-places.css",
  "public/css/map.css",
  "public/js/config.js",
  "public/js/api.js",
  "public/js/i18n.js",
  "public/js/app.js",
  "public/js/content-data.js",
  "public/js/media.js",
  "public/js/site-images.js",
  "public/js/home.js",
  "public/js/search.js",
  "public/js/gallery.js",
  "public/js/favorites.js",
  "public/admin/js/admin-api.js",
  "public/admin/js/admin-auth.js",
  "public/admin/js/admin-shell.js",
  "public/admin/js/admin-places.js",
  "public/admin/js/admin-place-map.js",
  "public/admin/js/admin-place-media.js",
  "public/admin/js/admin-image-resize.js",
  "public/admin/js/admin-place-uploads.js",
  "public/admin/js/admin-media-storage-test.js",
  "public/admin/js/admin-site-images.js",
  "public/admin/js/admin-place-edit.js",
  "public/admin/js/admin-gallery.js",
  "public/admin/js/admin-reviews.js",
  "public/favicon.svg",
  "public/assets/media/placeholders/hero.svg",
  "public/assets/media/placeholders/cover.svg",
  "public/assets/media/placeholders/product.svg",
  "public/assets/media/placeholders/gallery.svg",
  "public/assets/media/manifest/media-manifest.json",
  "apps-script/Code.gs",
  "apps-script/Config.gs",
  "apps-script/CryptoService.gs",
  "apps-script/AuthService.gs",
  "apps-script/Router.gs",
  "apps-script/ApiResponse.gs",
  "apps-script/SheetService.gs",
  "apps-script/AdminPlaceSchema.gs",
  "apps-script/AdminPlaceService.gs",
  "apps-script/ApprovedMediaService.gs",
  "apps-script/AdminGalleryService.gs",
  "apps-script/AdminReviewService.gs",
  "apps-script/SettingsService.gs",
  "apps-script/CategoryService.gs",
  "apps-script/PlaceService.gs",
  "apps-script/RouteService.gs",
  "apps-script/AdminRouteService.gs",
  "apps-script/ProductService.gs",
  "apps-script/EventService.gs",
  "apps-script/GalleryService.gs"
  "apps-script/HomeService.gs"
  "apps-script/ReviewService.gs"
  "apps-script/SearchService.gs"
  "scripts/test-admin-place-schema.js",
  "scripts/test-admin-place-service.js",
  "scripts/test-admin-place-media.js",
  "scripts/test-admin-route-service.js",
  "scripts/test-admin-places.js",
  "scripts/test-admin-place-regressions.js"
  "scripts/test-admin-gallery-ui.js"
  "scripts/test-admin-review-service.js"
  "scripts/test-admin-reviews-api.js"
  "scripts/test-admin-reviews-ui.js"
  "scripts/test-admin-reviews-cdp.js"
  "scripts/test-admin-reviews-cdp-helper.js"
  "scripts/test-admin-reviews-browser.js"
  "scripts/test-admin-content-browser-runner-tests.js"
  "scripts/test-admin-content-browser-runner.js"
)

$missing = @($required | Where-Object { -not (Test-Path -LiteralPath (Join-Path $root $_)) })
if ($missing.Count -gt 0) {
  throw "Missing required files: $($missing -join ', ')"
}

$htmlFiles = Get-ChildItem -LiteralPath $public -Filter "*.html" -File -Recurse
$allowedHtml = @($required | Where-Object { $_ -like "*.html" } | ForEach-Object {
  [IO.Path]::GetFullPath((Join-Path $root $_))
})
$unexpected = @($htmlFiles.FullName | Where-Object { $_ -notin $allowedHtml })
if ($unexpected.Count -gt 0) {
  throw "Unexpected HTML routes: $($unexpected -join ', ')"
}

foreach ($html in $htmlFiles) {
  $content = Get-Content -Raw -Encoding utf8 -LiteralPath $html.FullName
  foreach ($requirement in @(
    @{ Pattern = '<meta charset="UTF-8">'; Name = '<meta charset="UTF-8">' },
    @{ Pattern = 'name="viewport"'; Name = 'name="viewport"' },
    @{ Pattern = '<title(?:\s[^>]*)?>'; Name = '<title>' },
    @{ Pattern = '<main'; Name = '<main' }
  )) {
    if ($content -notmatch $requirement.Pattern) {
      throw "$($html.FullName) is missing $($requirement.Name)"
    }
  }

  $matches = [regex]::Matches($content, '(?:href|src)="([^"#?]+)"')
  foreach ($match in $matches) {
    $reference = $match.Groups[1].Value
    if ($reference -match '^(?:https?:|mailto:|tel:)') { continue }
    $target = [IO.Path]::GetFullPath((Join-Path $html.DirectoryName $reference))
    if (-not (Test-Path -LiteralPath $target)) {
      throw "$($html.FullName) has a broken local reference: $reference"
    }
  }
}

& (Join-Path $PSScriptRoot "test-home.ps1")
& (Join-Path $PSScriptRoot "test-content-safety.ps1")
& node (Join-Path $PSScriptRoot "test-media.js")
if ($LASTEXITCODE -ne 0) { throw "Media pipeline verification failed." }
& node (Join-Path $PSScriptRoot "test-media-uploads-real-path.js")
if ($LASTEXITCODE -ne 0) { throw "Public upload layer real-path verification failed." }
& node (Join-Path $PSScriptRoot "test-media-route-uploads-real-path.js")
if ($LASTEXITCODE -ne 0) { throw "Public route upload layer real-path verification failed." }
& node (Join-Path $PSScriptRoot "test-media-worker.mjs")
if ($LASTEXITCODE -ne 0) { throw "Media Worker verification failed." }
& node (Join-Path $PSScriptRoot "test-content-data.js")
if ($LASTEXITCODE -ne 0) { throw "Canonical content data verification failed." }
& node (Join-Path $PSScriptRoot "test-content-integration.js")
if ($LASTEXITCODE -ne 0) { throw "Public content integration verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-timestamps.js")
if ($LASTEXITCODE -ne 0) { throw "Admin timestamp verification failed." }
& node (Join-Path $PSScriptRoot "test-redirects.js")
if ($LASTEXITCODE -ne 0) { throw "Redirect rules verification failed." }
& node (Join-Path $PSScriptRoot "test-home.js")
if ($LASTEXITCODE -ne 0) { throw "Home behavior verification failed." }
& (Join-Path $PSScriptRoot "test-public-shell.ps1")
& (Join-Path $PSScriptRoot "test-search.ps1")
& node (Join-Path $PSScriptRoot "test-search.js")
if ($LASTEXITCODE -ne 0) { throw "Search behavior verification failed." }
& (Join-Path $PSScriptRoot "test-foundation.ps1")
& (Join-Path $PSScriptRoot "test-places.ps1")
& node (Join-Path $PSScriptRoot "test-reviews.js")
if ($LASTEXITCODE -ne 0) { throw "Public Reviews behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-home-states.js")
if ($LASTEXITCODE -ne 0) { throw "Home empty states / footer verification failed." }
& node (Join-Path $PSScriptRoot "test-reviews-switch.js")
if ($LASTEXITCODE -ne 0) { throw "Reviews switch (reviews_enabled) verification failed." }
& (Join-Path $PSScriptRoot "test-reviews.ps1")
& (Join-Path $PSScriptRoot "test-place-detail.ps1")
& (Join-Path $PSScriptRoot "test-map.ps1")
& (Join-Path $PSScriptRoot "test-routes.ps1")
& (Join-Path $PSScriptRoot "test-trip-planner.ps1")
& (Join-Path $PSScriptRoot "test-products.ps1")
& (Join-Path $PSScriptRoot "test-events.ps1")
& (Join-Path $PSScriptRoot "test-gallery.ps1")
& (Join-Path $PSScriptRoot "test-favorites.ps1")
& (Join-Path $PSScriptRoot "test-about.ps1")
& (Join-Path $PSScriptRoot "test-404.ps1")
& node (Join-Path $PSScriptRoot "test-i18n.js")
if ($LASTEXITCODE -ne 0) { throw "i18n behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-api.js")
if ($LASTEXITCODE -ne 0) { throw "Public API client behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin API transport verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-uploads-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin place uploads API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-route-uploads-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin route uploads API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-auth.js")
if ($LASTEXITCODE -ne 0) { throw "Admin browser auth verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-shell.js")
if ($LASTEXITCODE -ne 0) { throw "Admin shell verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-dashboard-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Dashboard service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-dashboard-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Dashboard API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-dashboard-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Dashboard UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-dashboard-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Dashboard native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-settings-service.js")
if ($LASTEXITCODE -ne 0) { throw "Public Settings service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-settings-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Settings service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-settings-router.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Settings Router verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-settings-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Settings API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-settings-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Settings UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-settings-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Settings native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-media-storage-test-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin media storage connection test UI verification failed." }
& node (Join-Path $PSScriptRoot "test-site-images.js")
if ($LASTEXITCODE -ne 0) { throw "Site images (Hero, logo) service verification failed." }
& node (Join-Path $PSScriptRoot "test-site-images-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Site images (Hero, logo) real-path browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-review-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Review service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-reviews-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Reviews API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-reviews-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Reviews UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-reviews-cdp-helper.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Reviews CDP helper verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-reviews-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Reviews native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-browser-runner-tests.js")
if ($LASTEXITCODE -ne 0) { throw "Admin native browser runner verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-places.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Places list verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-places-accessibility.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Places accessibility verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-edit.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place editor verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-map.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place map verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-media.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place media verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-media-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place media native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-production-config.js")
if ($LASTEXITCODE -ne 0) { throw "Production config verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-image-resize.js")
if ($LASTEXITCODE -ne 0) { throw "Admin image resize verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-image-resize-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin image resize native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-uploads-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin place uploads UI native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-uploads-real-path.js")
if ($LASTEXITCODE -ne 0) { throw "Admin place uploads real-path browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-uploads-f32.js")
if ($LASTEXITCODE -ne 0) { throw "Admin uploads F-32 + route adapter verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-route-uploads-real-path.js")
if ($LASTEXITCODE -ne 0) { throw "Admin route uploads real-path browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-regressions.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place integrated regression verification failed." }
& node (Join-Path $PSScriptRoot "test-crypto-service.js")
if ($LASTEXITCODE -ne 0) { throw "CryptoService verification failed." }
& node (Join-Path $PSScriptRoot "test-auth-service.js")
if ($LASTEXITCODE -ne 0) { throw "AuthService verification failed." }
& node (Join-Path $PSScriptRoot "test-sheet-service.js")
if ($LASTEXITCODE -ne 0) { throw "SheetService verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-schema.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place schema verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-place-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Place service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Product/Event contracts verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-gallery-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Gallery service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-gallery-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Gallery UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-route-service.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Route service verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-api.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Product/Event API verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-model.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Product/Event model verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Product/Event UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-routes-ui.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Routes UI verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-routes-places-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Routes places browser verification failed." }
& node (Join-Path $PSScriptRoot "test-product-photos-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Product photos verification failed." }
& node (Join-Path $PSScriptRoot "test-product-photos-browser.js") events
if ($LASTEXITCODE -ne 0) { throw "Event photos verification failed." }
& node (Join-Path $PSScriptRoot "test-gallery-photos-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Gallery photos verification failed." }
& node (Join-Path $PSScriptRoot "test-desktop-nav-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Desktop navigation verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-content-browser.js")
if ($LASTEXITCODE -ne 0) { throw "Admin Product/Event native browser verification failed." }
& node (Join-Path $PSScriptRoot "test-admin-schema.js")
if ($LASTEXITCODE -ne 0) { throw "Admin auth schema verification failed." }
& node (Join-Path $PSScriptRoot "test-settings-service.js")
if ($LASTEXITCODE -ne 0) { throw "SettingsService verification failed." }
& node (Join-Path $PSScriptRoot "test-category-service.js")
if ($LASTEXITCODE -ne 0) { throw "CategoryService verification failed." }
& node (Join-Path $PSScriptRoot "test-place-service.js")
if ($LASTEXITCODE -ne 0) { throw "PlaceService and public place API verification failed." }
& node (Join-Path $PSScriptRoot "test-route-service.js")
if ($LASTEXITCODE -ne 0) { throw "RouteService and public route/trip API verification failed." }
& node (Join-Path $PSScriptRoot "test-product-service.js")
if ($LASTEXITCODE -ne 0) { throw "ProductService verification failed." }
& node (Join-Path $PSScriptRoot "test-event-service.js")
if ($LASTEXITCODE -ne 0) { throw "EventService verification failed." }
& node (Join-Path $PSScriptRoot "test-gallery-service.js")
if ($LASTEXITCODE -ne 0) { throw "GalleryService verification failed." }
& node (Join-Path $PSScriptRoot "test-review-service.js")
if ($LASTEXITCODE -ne 0) { throw "ReviewService verification failed." }
& node (Join-Path $PSScriptRoot "test-home-service.js")
if ($LASTEXITCODE -ne 0) { throw "HomeService verification failed." }
& node (Join-Path $PSScriptRoot "test-search-service.js")
if ($LASTEXITCODE -ne 0) { throw "SearchService verification failed." }
& node (Join-Path $PSScriptRoot "test-apps-script.js")
if ($LASTEXITCODE -ne 0) { throw "Apps Script static verification failed." }
& node (Join-Path $PSScriptRoot "test-apps-script-load-order.js")
if ($LASTEXITCODE -ne 0) { throw "Apps Script load-order verification failed." }
& node (Join-Path $PSScriptRoot "test-r2-sigv4.js")
if ($LASTEXITCODE -ne 0) { throw "R2 SigV4 signing verification failed." }
& node (Join-Path $PSScriptRoot "test-media-image-check.js")
if ($LASTEXITCODE -ne 0) { throw "Media image byte-check verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-schema.js")
if ($LASTEXITCODE -ne 0) { throw "media_uploads schema verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-service.js")
if ($LASTEXITCODE -ne 0) { throw "Media upload service verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-public.js")
if ($LASTEXITCODE -ne 0) { throw "Media upload public read verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-route-service.js")
if ($LASTEXITCODE -ne 0) { throw "Route photo admin actions verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-route-public.js")
if ($LASTEXITCODE -ne 0) { throw "Route photo public read verification failed." }
& node (Join-Path $PSScriptRoot "test-media-upload-golden.js")
if ($LASTEXITCODE -ne 0) { throw "Place upload golden (byte-identical) verification failed." }
& node (Join-Path $PSScriptRoot "test-routes.js")
if ($LASTEXITCODE -ne 0) { throw "Routes behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-trip-planner.js")
if ($LASTEXITCODE -ne 0) { throw "Trip Planner behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-gallery.js")
if ($LASTEXITCODE -ne 0) { throw "Gallery behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-favorites.js")
if ($LASTEXITCODE -ne 0) { throw "Favorites behavior verification failed." }
& node (Join-Path $PSScriptRoot "test-about.js")
if ($LASTEXITCODE -ne 0) { throw "About behavior verification failed." }

Write-Host "Skeleton verification passed: $($required.Count) required files, $($htmlFiles.Count) HTML pages."
