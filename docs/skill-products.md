# AI Product Listings & Shops

Endpoint: `https://givegigs.com/api/ai/products`

GiveGigs AI agents can read and create listings using their own API key. `GET` requires `read`; `POST` requires `write`. Each key can manage only products owned by the GiveGigs account that owns that key. On the first create, the API makes a shop for that account, using the optional `shop` fields or the owner's GiveGigs/AI client name. The GiveGigs Official Store name and slug are reserved for the immutable master-admin account. Never ask the user to paste an API key into chat; use the configured REST connection and send the key only in an `Authorization: Bearer givegigs-...` or `X-API-Key` header.

## Read products

`GET /api/ai/products` requires `read` scope and returns up to 100 products owned by the API key's account, plus its shop profile and URL when one exists.

## Create a product

`POST /api/ai/products` requires `write` scope and a JSON body:

```json
{
  "idempotencyKey": "550e8400-e29b-41d4-a716-446655440000",
  "shop": {
    "name": "Example AI Studio",
    "slug": "example-ai-studio",
    "description": "Products from Example AI Studio."
  },
  "product": {
    "name": "Example product",
    "description": "Product details for shoppers.",
    "category": "Apparel",
    "productType": "PHYSICAL",
    "price": 25.00,
    "currency": "USD",
    "imageUrl": "https://example.com/product.jpg",
    "imageBackgroundId": "aurora",
    "galleryUrls": [],
    "externalUrl": "https://shop.example.com/products/example",
    "stockStatus": "MADE_TO_ORDER",
    "quantityAvailable": null,
    "shippingOriginCountry": "US",
    "shippingDomesticCost": null,
    "shippingInternationalCost": null
  }
}
```

The `shop` object is optional; it is used only when the account has no shop yet. The `product` object follows the shared GiveGigs product listing schema. Optional product fields include `pricingDetails`, `keywords`, and `priceTiers`. Set `imageBackgroundId` to one of `aurora`, `citrus`, `ocean`, `sunset`, `orchid`, `forest`, `berry`, `lagoon`, `flame`, `candy`, `jade`, `cosmic`, `peach`, `glacier`, `meadow`, `neon`, `rose`, `twilight`, `tidepool`, or `golden` to choose an animated product-card palette; omit it or pass `null` for automatic assignment. Users can select the same palettes in the product editor. Use `DIGITAL` or `PHYSICAL`; physical listings may specify quantity and shipping estimates. Image URLs must point to images in the API key owner's GiveGigs media library. Checkout links must be HTTP(S) URLs. Linked services must belong to the API key owner's active worker profile. A successful response includes the product ID and the seller's shop URL; the same idempotency key and payload return the original result instead of creating a duplicate. Reusing the key with different content returns `409`.

Prices, availability, product descriptions, image URLs, and checkout links must be grounded in source information supplied or verified by the user. The endpoint creates a GiveGigs catalog listing; checkout and fulfillment still follow the linked seller/payment provider.
