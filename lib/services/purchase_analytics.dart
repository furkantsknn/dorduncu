import 'package:firebase_analytics/firebase_analytics.dart';

/// Store purchase events. Purchase tokens and order ids are never sent.
class PurchaseAnalytics {
  const PurchaseAnalytics._();

  static Future<void> log({
    required String name,
    required String googlePlayProductId,
    String? internalProductId,
    String? errorCode,
  }) async {
    final Map<String, Object> parameters = <String, Object>{
      'google_play_product_id': _clip(googlePlayProductId),
      'source': 'market',
    };

    final String productId = internalProductId?.trim() ?? '';
    if (productId.isNotEmpty) {
      parameters['internal_product_id'] = _clip(productId);
    }

    final String code = errorCode?.trim() ?? '';
    if (code.isNotEmpty) {
      parameters['error_code'] = _clip(code);
    }

    try {
      await FirebaseAnalytics.instance.logEvent(
        name: name,
        parameters: parameters,
      );
    } catch (_) {
      // Analytics must not block a Play purchase.
    }
  }

  /// Records the active iOS StoreKit 2 storefront country code alongside the
  /// returned product currency so pricing currency issues can be verified from
  /// real StoreKit telemetry rather than inferred.
  static Future<void> logStorefrontDiagnostic({
    required String? storefrontCountryCode,
    required String? currencyCode,
    required String sampleProductId,
    required String samplePrice,
  }) async {
    final String storefront = storefrontCountryCode?.trim().toUpperCase() ?? '';
    final String currency = currencyCode?.trim().toUpperCase() ?? '';
    try {
      await FirebaseAnalytics.instance.logEvent(
        name: 'ios_storefront_prices_loaded',
        parameters: <String, Object>{
          'storefront_country_code': storefront.isEmpty
              ? 'unknown'
              : _clip(storefront),
          'currency_code': currency.isEmpty ? 'unknown' : _clip(currency),
          'sample_product_id': _clip(sampleProductId),
          'sample_price': _clip(samplePrice),
          'source': 'market',
        },
      );
    } catch (_) {
      // Telemetry must never block store pricing or purchases.
    }
  }

  static String _clip(String value) {
    final String trimmed = value.trim();
    if (trimmed.length <= 100) {
      return trimmed;
    }
    return trimmed.substring(0, 100);
  }
}
