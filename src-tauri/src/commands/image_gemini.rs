//! Gemini image models ("Nano Banana") through Google's own `generateContent`
//! API, on Google directly or on a relay that passes the Gemini format through.
//! One request yields one image, so a count of n sends n requests together.
use super::{
    decode_image_data, network_error, read_limited_response, validated_image_url,
    ImageGenerationRequest, ImageGenerationResponse, MAX_IMAGE_BYTES,
};
use crate::core::newapi;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};

/// Every aspect ratio a current Gemini image model takes; the form offers each
/// model its own subset.
pub(super) const ASPECT_RATIOS: [&str; 14] = [
    "1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9",
    "21:9",
];
pub(super) const IMAGE_SIZES: [&str; 4] = ["512", "1K", "2K", "4K"];

/// A Gemini image model, by the names Google and relays give them.
pub(super) fn is_gemini_model(model: &str) -> bool {
    let model = model.trim().to_ascii_lowercase();
    let model = model.rsplit('/').next().unwrap_or(&model);
    model.starts_with("gemini") || model.contains("nano-banana")
}

/// `auto`, or `<ratio>@<size>` such as `16:9@2K`; either half may be `auto`.
pub(super) fn valid_size(size: &str) -> bool {
    if size == "auto" {
        return true;
    }
    let Some((ratio, image_size)) = size.split_once('@') else {
        return false;
    };
    (ratio == "auto" || ASPECT_RATIOS.contains(&ratio))
        && (image_size == "auto" || IMAGE_SIZES.contains(&image_size))
}

fn image_config(size: &str) -> Option<Value> {
    let (ratio, image_size) = size.split_once('@')?;
    let mut config = serde_json::Map::new();
    if ratio != "auto" {
        config.insert("aspectRatio".into(), json!(ratio));
    }
    if image_size != "auto" {
        config.insert("imageSize".into(), json!(image_size));
    }
    (!config.is_empty()).then(|| Value::Object(config))
}

fn is_google(url: &reqwest::Url) -> bool {
    url.host_str().is_some_and(|host| host == "googleapis.com" || host.ends_with(".googleapis.com"))
}

/// `…/v1beta/models/<model>:generateContent` under the site root, whatever API
/// path the user pasted (the OpenAI-compatible `/v1beta/openai` included).
pub(super) fn endpoint(base: &str, model: &str) -> Result<reqwest::Url, String> {
    let mut root = newapi::base_url(base)?;
    let mut path = root.path().trim_end_matches('/').to_owned();
    for suffix in ["/openai", "/v1beta", "/v1"] {
        if let Some(stripped) = path.strip_suffix(suffix) {
            path = stripped.to_owned();
        }
    }
    root.set_path(&format!("{path}/"));
    let model = model.trim().trim_start_matches("models/");
    if model.is_empty() || !model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_')) {
        return Err("image.errors.model".into());
    }
    root.join(&format!("v1beta/models/{model}:generateContent"))
        .map_err(|_| "image.errors.config".into())
}

/// Google takes its API key in `x-goog-api-key` and refuses it as a bearer token;
/// relays that pass the format through accept either, so they get both.
fn headers(url: &reqwest::Url, api_key: &str) -> Result<HeaderMap, String> {
    let key = api_key.trim().strip_prefix("Bearer ").unwrap_or(api_key.trim());
    let mut headers = HeaderMap::new();
    let mut value = HeaderValue::from_str(key).map_err(|_| "image.errors.apiKey")?;
    value.set_sensitive(true);
    headers.insert("x-goog-api-key", value);
    if !is_google(url) {
        headers.insert(AUTHORIZATION, newapi::auth_header(key)?);
    }
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    Ok(headers)
}

/// The prompt, then the references in order so the prompt's 图1, 图2… match.
fn body(request: &ImageGenerationRequest, references: &[(String, String)]) -> Value {
    let mut parts = vec![json!({ "text": request.prompt })];
    for (mime, data) in references {
        parts.push(json!({ "inline_data": { "mime_type": mime, "data": data } }));
    }
    let mut generation = json!({ "responseModalities": ["TEXT", "IMAGE"] });
    if let Some(config) = image_config(&request.size) {
        generation["imageConfig"] = config;
    }
    json!({ "contents": [{ "role": "user", "parts": parts }], "generationConfig": generation })
}

/// The first image of the answer and any text that came with it.
fn read_answer(value: &Value) -> Result<(String, String), String> {
    if value.pointer("/promptFeedback/blockReason").is_some() {
        return Err("image.errors.blocked".into());
    }
    let candidate = value.pointer("/candidates/0").ok_or("image.errors.response")?;
    let parts = candidate
        .pointer("/content/parts")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut text = Vec::new();
    let mut image = None;
    for part in parts.iter().filter(|part| part.get("thought").and_then(Value::as_bool) != Some(true)) {
        if let Some(inline) = part.get("inlineData").or_else(|| part.get("inline_data")) {
            if image.is_none() {
                image = inline.get("data").and_then(Value::as_str).map(str::to_owned);
            }
        } else if let Some(line) = part.get("text").and_then(Value::as_str) {
            text.push(line.trim().to_owned());
        }
    }
    match image {
        Some(data) => Ok((data, text.join("\n").trim().to_owned())),
        None => Err(
            match candidate.get("finishReason").and_then(Value::as_str) {
                Some("SAFETY" | "IMAGE_SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII" | "IMAGE_PROHIBITED_CONTENT") => {
                    "image.errors.blocked"
                }
                _ => "image.errors.noImage",
            }
            .into(),
        ),
    }
}

async fn one(
    client: &reqwest::Client,
    url: reqwest::Url,
    headers: HeaderMap,
    body: &Value,
) -> Result<(String, String), String> {
    let response = client.post(url).headers(headers).json(body).send().await.map_err(network_error)?;
    let status = response.status();
    let bytes = read_limited_response(response, MAX_IMAGE_BYTES.div_ceil(3) * 4 + 1024 * 1024).await?;
    if !status.is_success() {
        return Err(match status.as_u16() {
            400 => "image.errors.rejected",
            401 | 403 => "image.errors.auth",
            404 => "image.errors.notFound",
            429 => "image.errors.rateLimit",
            _ => "image.errors.server",
        }
        .into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "image.errors.response")?;
    let (data, text) = read_answer(&value)?;
    if data.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err("image.errors.responseTooLarge".into());
    }
    let url = super::super::blocking(move || {
        let bytes = STANDARD.decode(data.trim()).map_err(|_| "image.errors.response")?;
        validated_image_url(bytes)
    })
    .await?;
    Ok((url, text))
}

pub(super) async fn generate(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    request: ImageGenerationRequest,
) -> Result<ImageGenerationResponse, String> {
    let url = endpoint(base_url, &request.model)?;
    let headers = headers(&url, api_key)?;
    let images = request.images.clone();
    let references = super::super::blocking(move || {
        images
            .iter()
            .map(|image| {
                decode_image_data(image).map(|(bytes, mime, _)| (mime, STANDARD.encode(bytes)))
            })
            .collect::<Result<Vec<_>, _>>()
    })
    .await?;
    let body = body(&request, &references);
    let results = futures_util::future::join_all(
        (0..request.count).map(|_| one(client, url.clone(), headers.clone(), &body)),
    )
    .await;
    let mut images = Vec::new();
    let mut notes = Vec::new();
    let mut first_error = None;
    for result in results {
        match result {
            Ok((image, note)) => {
                images.push(image);
                notes.push(note);
            }
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }
    }
    // Some of several images is still a result; none is the first reason why.
    if images.is_empty() {
        return Err(first_error.unwrap_or_else(|| "image.errors.response".into()));
    }
    Ok(ImageGenerationResponse { images, model: request.model, revised_prompts: notes })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(size: &str) -> ImageGenerationRequest {
        serde_json::from_value(json!({ "model": "gemini-3.1-flash-image", "prompt": "a red fox", "size": size, "count": 1 })).unwrap()
    }

    #[test]
    fn gemini_models_are_told_apart_from_gpt_image() {
        for model in ["gemini-3.1-flash-image", "models/gemini-3-pro-image", "gemini-nano-banana-2.1", "Nano-Banana-Pro"] {
            assert!(is_gemini_model(model), "{model}");
        }
        for model in ["gpt-image-2.6-flare", "dall-e-3", "imagen"] {
            assert!(!is_gemini_model(model), "{model}");
        }
    }

    #[test]
    fn sizes_are_a_ratio_and_a_resolution() {
        for size in ["auto", "16:9@2K", "1:8@512", "auto@4K", "21:9@auto"] {
            assert!(valid_size(size), "{size}");
        }
        for size in ["1024x1024", "7:5@2K", "16:9@3K", "16:9", "16:9@2k"] {
            assert!(!valid_size(size), "{size}");
        }
        assert_eq!(image_config("16:9@2K"), Some(json!({ "aspectRatio": "16:9", "imageSize": "2K" })));
        assert_eq!(image_config("auto@4K"), Some(json!({ "imageSize": "4K" })));
        assert_eq!(image_config("auto"), None);
    }

    #[test]
    fn the_endpoint_is_the_native_route_whatever_was_pasted() {
        for base in [
            "https://generativelanguage.googleapis.com",
            "https://generativelanguage.googleapis.com/v1beta",
            "https://generativelanguage.googleapis.com/v1beta/openai/",
        ] {
            assert_eq!(
                endpoint(base, "models/gemini-3.1-flash-image").unwrap().as_str(),
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent"
            );
        }
        assert_eq!(
            endpoint("https://relay.example/v1", "gemini-3-pro-image").unwrap().as_str(),
            "https://relay.example/v1beta/models/gemini-3-pro-image:generateContent"
        );
        assert!(endpoint("https://relay.example", "gemini/../x").is_err());
    }

    #[test]
    fn google_gets_its_key_header_only_and_relays_get_a_bearer_too() {
        let google = endpoint("https://generativelanguage.googleapis.com", "gemini-3.1-flash-image").unwrap();
        let google = headers(&google, "AIza-key").unwrap();
        assert_eq!(google["x-goog-api-key"], "AIza-key");
        assert!(google.get(AUTHORIZATION).is_none(), "Google refuses API keys as bearer tokens");
        let relay = endpoint("https://relay.example", "gemini-3.1-flash-image").unwrap();
        let relay = headers(&relay, "sk-relay").unwrap();
        assert_eq!(relay["x-goog-api-key"], "sk-relay");
        assert_eq!(relay[AUTHORIZATION], "Bearer sk-relay");
    }

    #[test]
    fn the_body_carries_the_prompt_then_the_references_in_order() {
        let refs = vec![("image/png".to_owned(), "AAA".to_owned()), ("image/jpeg".to_owned(), "BBB".to_owned())];
        let value = body(&request("16:9@2K"), &refs);
        let parts = value.pointer("/contents/0/parts").unwrap().as_array().unwrap();
        assert_eq!(parts[0]["text"], "a red fox");
        assert_eq!(parts[1]["inline_data"]["data"], "AAA");
        assert_eq!(parts[2]["inline_data"]["mime_type"], "image/jpeg");
        assert_eq!(value["generationConfig"]["imageConfig"], json!({ "aspectRatio": "16:9", "imageSize": "2K" }));
        assert_eq!(value["generationConfig"]["responseModalities"], json!(["TEXT", "IMAGE"]));
        assert!(body(&request("auto"), &[])["generationConfig"].get("imageConfig").is_none());
    }

    #[test]
    fn answers_yield_the_image_and_text_and_refusals_say_so() {
        let answer = json!({ "candidates": [{ "content": { "parts": [
            { "text": "thinking", "thought": true },
            { "text": "Here is your fox." },
            { "inlineData": { "mimeType": "image/png", "data": "IMG" } }
        ] } }] });
        assert_eq!(read_answer(&answer).unwrap(), ("IMG".to_owned(), "Here is your fox.".to_owned()));
        let snake = json!({ "candidates": [{ "content": { "parts": [{ "inline_data": { "mime_type": "image/png", "data": "S" } }] } }] });
        assert_eq!(read_answer(&snake).unwrap().0, "S");
        assert_eq!(read_answer(&json!({ "promptFeedback": { "blockReason": "SAFETY" } })).unwrap_err(), "image.errors.blocked");
        let refused = json!({ "candidates": [{ "finishReason": "IMAGE_SAFETY", "content": { "parts": [] } }] });
        assert_eq!(read_answer(&refused).unwrap_err(), "image.errors.blocked");
        let text_only = json!({ "candidates": [{ "finishReason": "STOP", "content": { "parts": [{ "text": "I can't draw that." }] } }] });
        assert_eq!(read_answer(&text_only).unwrap_err(), "image.errors.noImage");
    }
}
