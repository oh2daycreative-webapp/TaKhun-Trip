function routeRequest_(method, event) {
  var parameters = event && event.parameter ? event.parameter : {};
  var queryAction = parameters.action ? String(parameters.action).trim() : "";
  var action = method === "GET" ? queryAction : "";

  try {
    if (method === "GET") {
      switch (action) {
        case "getSettings":
          return createJsonResponse_(getSettings_(parameters));
        case "getHomeData":
          return createJsonResponse_(getHomeData_(parameters));
        case "getCategories":
          return createJsonResponse_(getCategories_(parameters));
        case "getPlaces":
          return createJsonResponse_(getPlaces_(parameters));
        case "getPlaceDetail":
          return createJsonResponse_(getPlaceDetail_(parameters));
        case "getMapPlaces":
          return createJsonResponse_(getMapPlaces_(parameters));
        case "getPlaceUploads":
          return createJsonResponse_(getPlaceUploads_(parameters));
        case "getRouteUploads":
          return createJsonResponse_(getRouteUploads_(parameters));
        case "getProductUploads":
          return createJsonResponse_(getProductUploads_(parameters));
        case "getEventUploads":
          return createJsonResponse_(getEventUploads_(parameters));
        case "getGalleryUploads":
          return createJsonResponse_(getGalleryUploads_(parameters));
        case "getSiteImages":
          return createJsonResponse_(getSiteImages_(parameters));
        case "getRoutes":
          return createJsonResponse_(getRoutes_(parameters));
        case "getRouteDetail":
          return createJsonResponse_(getRouteDetail_(parameters));
        case "getTripTemplates":
          return createJsonResponse_(getTripTemplates_(parameters));
        case "getProducts":
          return createJsonResponse_(getProducts_(parameters));
        case "getProductDetail":
          return createJsonResponse_(getProductDetail_(parameters));
        case "getEvents":
          return createJsonResponse_(getEvents_(parameters));
        case "getEventDetail":
          return createJsonResponse_(getEventDetail_(parameters));
        case "getGallery":
          return createJsonResponse_(getGallery_(parameters));
        case "getReviews":
          return createJsonResponse_(getReviews_(parameters));
        case "searchAll":
          return createJsonResponse_(searchAll_(parameters));
      }
    }

    if (method === "POST") {
      var hasPostBody = event && event.postData && typeof event.postData.contents === "string" && event.postData.contents.trim();
      if (!hasPostBody && (!queryAction || queryAction === "submitReview")) {
        return createJsonResponse_({ ok: false, error: { code: "VALIDATION_ERROR", message: "ข้อมูลคำขอไม่ถูกต้อง" } });
      }
      if (hasPostBody) {
        var body;
        try {
          body = JSON.parse(event.postData.contents);
        } catch (_jsonError) {
          return createJsonResponse_({ ok: false, error: { code: "VALIDATION_ERROR", message: "ข้อมูลคำขอไม่ถูกต้อง" } });
        }
        action = body && typeof body === "object" && !Array.isArray(body) && typeof body.action === "string" ? body.action.trim() : "";
        var exactBodyKeys = function (expected) {
          if (!body || typeof body !== "object" || Array.isArray(body)) return false;
          var actual = Object.keys(body).sort();
          var wanted = expected.slice().sort();
          return actual.length === wanted.length && actual.every(function (key, index) { return key === wanted[index]; });
        };
        if (body && body.action === "adminGetSettings" && exactBodyKeys(["action", "token"])) return createJsonResponse_(adminGetSettings_(body.token));
        if (body && body.action === "updateSettings" && exactBodyKeys(["action", "token", "payload"])) return createJsonResponse_(updateSettings_(body.token, body.payload));
        if (action === "submitReview") return createJsonResponse_(submitReview_(body.payload));
        if (action === "adminLogin") return createJsonResponse_(adminLogin_(body.payload));
        if (action === "adminValidateSession") return createJsonResponse_(adminValidateSession_(body.token));
        if (action === "adminLogout") return createJsonResponse_(adminLogout_(body.token));
        if (body && body.action === "adminGetDashboard") return createJsonResponse_(adminGetDashboard_(body.token));
        if (action === "adminGetProducts") return createJsonResponse_(adminGetProducts_(body.token, body.payload));
        if (action === "adminGetProductDetail") return createJsonResponse_(adminGetProductDetail_(body.token, body.payload));
        if (action === "createProduct") return createJsonResponse_(createProduct_(body.token, body.payload));
        if (action === "updateProduct") return createJsonResponse_(updateProduct_(body.token, body.payload));
        if (action === "deleteProduct") return createJsonResponse_(deleteProduct_(body.token, body.payload));
        if (action === "adminGetEvents") return createJsonResponse_(adminGetEvents_(body.token, body.payload));
        if (action === "adminGetEventDetail") return createJsonResponse_(adminGetEventDetail_(body.token, body.payload));
        if (action === "createEvent") return createJsonResponse_(createEvent_(body.token, body.payload));
        if (action === "updateEvent") return createJsonResponse_(updateEvent_(body.token, body.payload));
        if (action === "deleteEvent") return createJsonResponse_(deleteEvent_(body.token, body.payload));
        if (action === "adminGetRoutes") return createJsonResponse_(adminGetRoutes_(body.token, body.payload));
        if (action === "adminGetRouteDetail") return createJsonResponse_(adminGetRouteDetail_(body.token, body.payload));
        if (action === "createRoute") return createJsonResponse_(createRoute_(body.token, body.payload));
        if (action === "updateRoute") return createJsonResponse_(updateRoute_(body.token, body.payload));
        if (action === "deleteRoute") return createJsonResponse_(deleteRoute_(body.token, body.payload));
        if (action === "adminGetGallery") return createJsonResponse_(adminGetGallery_(body.token, body.payload));
        if (action === "adminGetGalleryDetail") return createJsonResponse_(adminGetGalleryDetail_(body.token, body.payload));
        if (action === "adminGetGalleryMediaOptions") return createJsonResponse_(adminGetGalleryMediaOptions_(body.token, body.payload));
        if (action === "createGalleryItem") return createJsonResponse_(createGalleryItem_(body.token, body.payload));
        if (action === "updateGalleryItem") return createJsonResponse_(updateGalleryItem_(body.token, body.payload));
        if (action === "deleteGalleryItem") return createJsonResponse_(deleteGalleryItem_(body.token, body.payload));
        if (action === "adminGetReviews") return createJsonResponse_(adminGetReviews_(body.token, body.payload));
        if (action === "adminGetReviewDetail") return createJsonResponse_(adminGetReviewDetail_(body.token, body.payload));
        if (action === "approveReview") return createJsonResponse_(approveReview_(body.token, body.payload));
        if (action === "hideReview") return createJsonResponse_(hideReview_(body.token, body.payload));
        if (action === "replyReview") return createJsonResponse_(replyReview_(body.token, body.payload));
        if (action === "clearReviewReply") return createJsonResponse_(clearReviewReply_(body.token, body.payload));
        if (action === "deleteReview") return createJsonResponse_(deleteReview_(body.token, body.payload));
        if (action === "adminGetPlaces") return createJsonResponse_(adminGetPlaces_(body.token, body.payload));
        if (action === "adminGetPlaceDetail") return createJsonResponse_(adminGetPlaceDetail_(body.token, body.payload));
        if (action === "adminCreatePlace") return createJsonResponse_(adminCreatePlace_(body.token, body.payload));
        if (action === "adminSavePlaceDraft") return createJsonResponse_(adminSavePlaceDraft_(body.token, body.payload));
        if (action === "adminPublishPlace") return createJsonResponse_(adminPublishPlace_(body.token, body.payload));
        if (action === "adminInspectPlaceDependencies") return createJsonResponse_(adminInspectPlaceDependencies_(body.token, body.payload));
        if (action === "adminUnpublishPlace") return createJsonResponse_(adminUnpublishPlace_(body.token, body.payload));
        if (action === "adminArchivePlace") return createJsonResponse_(adminArchivePlace_(body.token, body.payload));
        if (action === "adminRestorePlace") return createJsonResponse_(adminRestorePlace_(body.token, body.payload));
        if (action === "adminGetPlaceMediaOptions") return createJsonResponse_(adminGetPlaceMediaOptions_(body.token, body.payload));
        if (action === "adminInspectPlaceCreateDestinations") return createJsonResponse_(adminInspectPlaceCreateDestinations_(body.token, body.payload));
        if (action === "adminUploadPlaceImage") return createJsonResponse_(adminUploadPlaceImage_(body.token, body.payload));
        if (action === "adminGetPlaceUploads") return createJsonResponse_(adminGetPlaceUploads_(body.token, body.payload));
        if (action === "adminDeletePlaceUpload") return createJsonResponse_(adminDeletePlaceUpload_(body.token, body.payload));
        if (action === "adminRetryPlaceUploadDeletes") return createJsonResponse_(adminRetryPlaceUploadDeletes_(body.token, body.payload));
        if (action === "adminSavePlaceUploads") return createJsonResponse_(adminSavePlaceUploads_(body.token, body.payload));
        if (action === "adminTestMediaStorage") return createJsonResponse_(adminTestMediaStorage_(body.token, body.payload));
        if (action === "adminUploadRouteImage") return createJsonResponse_(adminUploadRouteImage_(body.token, body.payload));
        if (action === "adminGetRouteUploads") return createJsonResponse_(adminGetRouteUploads_(body.token, body.payload));
        if (action === "adminDeleteRouteUpload") return createJsonResponse_(adminDeleteRouteUpload_(body.token, body.payload));
        if (action === "adminRetryRouteUploadDeletes") return createJsonResponse_(adminRetryRouteUploadDeletes_(body.token, body.payload));
        if (action === "adminSaveRouteUploads") return createJsonResponse_(adminSaveRouteUploads_(body.token, body.payload));
        if (action === "adminUploadProductImage") return createJsonResponse_(adminUploadProductImage_(body.token, body.payload));
        if (action === "adminGetProductUploads") return createJsonResponse_(adminGetProductUploads_(body.token, body.payload));
        if (action === "adminDeleteProductUpload") return createJsonResponse_(adminDeleteProductUpload_(body.token, body.payload));
        if (action === "adminRetryProductUploadDeletes") return createJsonResponse_(adminRetryProductUploadDeletes_(body.token, body.payload));
        if (action === "adminSaveProductUploads") return createJsonResponse_(adminSaveProductUploads_(body.token, body.payload));
        if (action === "adminUploadEventImage") return createJsonResponse_(adminUploadEventImage_(body.token, body.payload));
        if (action === "adminGetEventUploads") return createJsonResponse_(adminGetEventUploads_(body.token, body.payload));
        if (action === "adminDeleteEventUpload") return createJsonResponse_(adminDeleteEventUpload_(body.token, body.payload));
        if (action === "adminRetryEventUploadDeletes") return createJsonResponse_(adminRetryEventUploadDeletes_(body.token, body.payload));
        if (action === "adminSaveEventUploads") return createJsonResponse_(adminSaveEventUploads_(body.token, body.payload));
        if (action === "adminUploadGalleryImage") return createJsonResponse_(adminUploadGalleryImage_(body.token, body.payload));
        if (action === "adminGetGalleryUploads") return createJsonResponse_(adminGetGalleryUploads_(body.token, body.payload));
        if (action === "adminDeleteGalleryUpload") return createJsonResponse_(adminDeleteGalleryUpload_(body.token, body.payload));
        if (action === "adminRetryGalleryUploadDeletes") return createJsonResponse_(adminRetryGalleryUploadDeletes_(body.token, body.payload));
        if (action === "adminSaveGalleryUploads") return createJsonResponse_(adminSaveGalleryUploads_(body.token, body.payload));
        if (action === "adminGetGalleryOverview") return createJsonResponse_(adminGetGalleryOverview_(body.token, body.payload));
        if (action === "adminReorderGallery") return createJsonResponse_(adminReorderGallery_(body.token, body.payload));
        if (action === "adminGetSiteImages") return createJsonResponse_(adminGetSiteImages_(body.token, body.payload));
        if (action === "adminSetSiteImage") return createJsonResponse_(adminSetSiteImage_(body.token, body.payload));
        if (action === "adminClearSiteImage") return createJsonResponse_(adminClearSiteImage_(body.token, body.payload));
        if (action === "adminRetrySiteImageDeletes") return createJsonResponse_(adminRetrySiteImageDeletes_(body.token, body.payload));
      }
    }

    return createJsonResponse_({
      ok: false,
      error: {
        code: "UNKNOWN_ACTION",
        message: "ไม่พบ action ที่เรียก"
      }
    });
  } catch (_error) {
    return createJsonResponse_({
      ok: false,
      error: {
        code: "SERVER_ERROR",
        message: "เกิดข้อผิดพลาดของระบบ"
      }
    });
  }
}
