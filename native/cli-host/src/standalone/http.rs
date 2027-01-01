//! Provider API transport only. Repository Git traffic continues to use
//! lifelog-git-cache. Credentials are never forwarded through redirects.
use std::{collections::BTreeMap, time::Duration};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use url::Url;

pub(crate) struct Request {
    pub url: String,
    pub method: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
}
pub(crate) struct Response {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}
pub(crate) fn client() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .https_only(true)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(45)))
        .http_status_as_error(false)
        .user_agent("LifeLog-CLI")
        .build()
        .into()
}
fn provider_url(value: &str) -> std::result::Result<Url, Box<dyn std::error::Error>> {
    let url = Url::parse(value)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !(url.host_str() == Some("api.github.com")
            || (url.host_str() == Some("gitee.com") && url.path().starts_with("/api/v5/")))
    {
        return Err("unsupported provider".into());
    }
    Ok(url)
}
pub(crate) fn send(
    agent: &ureq::Agent,
    data: Request,
) -> std::result::Result<Response, Box<dyn std::error::Error>> {
    let url = provider_url(&data.url)?;
    let mut req = ureq::http::Request::builder()
        .method(data.method.as_str())
        .uri(url.as_str());
    for (key, value) in data.headers {
        if !matches!(
            key.to_ascii_lowercase().as_str(),
            "accept"
                | "authorization"
                | "content-type"
                | "cache-control"
                | "pragma"
                | "x-github-api-version"
        ) {
            return Err("unexpected header".into());
        }
        req = req.header(key, value);
    }
    let mut res = match data.body {
        Some(body) => agent.run(req.body(body)?)?,
        None => agent.run(req.body(())?)?,
    };
    if res.status().is_redirection() {
        return Err("redirect".into());
    }
    let mut headers = BTreeMap::new();
    for key in ["x-ratelimit-remaining", "x-ratelimit-reset", "retry-after"] {
        if let Some(v) = res.headers().get(key).and_then(|v| v.to_str().ok()) {
            headers.insert(key.to_owned(), v.to_owned());
        }
    }
    // A provider may wrap a full 64 MiB object in a base64 JSON envelope.
    let text = res
        .body_mut()
        .with_config()
        .limit(128 * 1024 * 1024)
        .read_to_string()?;
    Ok(Response {
        status: res.status().as_u16(),
        headers,
        body: text,
    })
}
#[cfg(test)]
mod tests {
    use super::provider_url;

    #[test]
    fn restrict_provider_requests_to_the_expected_https_origins() {
        for value in [
            "https://api.github.com/repos/sample/repo/git/trees/main",
            "https://gitee.com/api/v5/repos/sample/repo/contents?ref=main",
        ] {
            assert!(provider_url(value).is_ok());
        }
        for value in [
            "http://api.github.com/",
            "https://api.github.com:444/",
            "https://api.github.com.example.invalid/",
            "https://user@api.github.com/",
            "https://github.com/",
            "https://gitee.com/api/v50/",
            "https://gitee.com/api/v5/../other/",
            "https://api.github.com/#other",
        ] {
            assert!(provider_url(value).is_err());
        }
    }
}
