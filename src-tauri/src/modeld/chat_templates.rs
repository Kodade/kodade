use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;
use sha2::{Digest, Sha256};

const SHIPPED_FIXES: &str = include_str!("chat_template_fixes.json");
const SUPPORTED_VERSION: u32 = 1;

#[derive(Debug, Deserialize)]
struct ArchitectureFix {
    contains: String,
    template: String,
}

#[derive(Debug, Deserialize)]
pub struct TemplateFixes {
    version: u32,
    default: String,
    #[serde(default)]
    by_template_sha256: HashMap<String, String>,
    #[serde(default)]
    by_architecture: Vec<ArchitectureFix>,
}

impl TemplateFixes {
    pub fn from_json(json: &str) -> Result<Self, String> {
        let fixes: Self = serde_json::from_str(json)
            .map_err(|error| format!("invalid chat template fixes: {error}"))?;
        if fixes.version != SUPPORTED_VERSION {
            return Err(format!(
                "unsupported chat template fixes version {}",
                fixes.version
            ));
        }
        Ok(fixes)
    }

    pub fn shipped() -> &'static Self {
        static SHIPPED: OnceLock<TemplateFixes> = OnceLock::new();
        SHIPPED.get_or_init(|| {
            Self::from_json(SHIPPED_FIXES).expect("shipped chat template fixes are valid")
        })
    }

    pub fn replacement_for(&self, embedded_template: &str) -> Option<&str> {
        let digest = Sha256::digest(embedded_template.as_bytes());
        let hash: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        self.by_template_sha256.get(&hash).map(String::as_str)
    }

    pub fn fallback_for(&self, architecture: Option<&str>) -> &str {
        let architecture = architecture.map(str::to_ascii_lowercase);
        architecture
            .as_deref()
            .and_then(|architecture| {
                self.by_architecture
                    .iter()
                    .find(|fix| architecture.contains(&fix.contains))
            })
            .map_or(self.default.as_str(), |fix| fix.template.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipped_fallbacks_are_keyed_by_model_architecture() {
        let fixes = TemplateFixes::shipped();
        assert_eq!(fixes.fallback_for(Some("llama")), "llama3");
        assert_eq!(fixes.fallback_for(Some("LLaMA")), "llama3");
        assert_eq!(fixes.fallback_for(Some("qwen2")), "chatml");
        assert_eq!(fixes.fallback_for(None), "chatml");
    }

    #[test]
    fn a_new_fix_is_data_not_code() {
        let broken = "{% for message in messages %}broken{% endfor %}";
        let hash: String = Sha256::digest(broken.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let fixes = TemplateFixes::from_json(&format!(
            r#"{{"version":1,"default":"chatml",
                "by_template_sha256":{{"{hash}":"gemma"}},
                "by_architecture":[{{"contains":"phi3","template":"phi3"}}]}}"#
        ))
        .unwrap();
        assert_eq!(fixes.replacement_for(broken), Some("gemma"));
        assert_eq!(fixes.replacement_for("a working template"), None);
        assert_eq!(fixes.fallback_for(Some("phi3")), "phi3");
        assert_eq!(fixes.fallback_for(Some("llama")), "chatml");
    }

    #[test]
    fn unknown_registry_versions_are_refused() {
        let error = TemplateFixes::from_json(r#"{"version":2,"default":"chatml"}"#).unwrap_err();
        assert!(error.contains("version 2"));
    }
}
