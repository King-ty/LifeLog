//! Stable identifiers and progress rules. Inputs retain fractional minutes.
use serde::Deserialize;
use serde_json::{json, Value};

pub fn level(value: f64, target: f64, ceiling: f64, maximum: bool) -> i32 {
    let epsilon = 1e-8;
    if value > ceiling + epsilon {
        1
    } else if !maximum && value + epsilon < target {
        -1
    } else {
        0
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Log {
    habit: String,
    day: String,
    check: bool,
    skipped: bool,
    total: bool,
    amount: f64,
}
impl Log {
    pub fn plan(&self) -> Value {
        let suffix = if self.check {
            Some("day")
        } else if self.skipped {
            Some("skip")
        } else if self.total {
            Some("total")
        } else {
            None
        };
        let id = suffix.map(|part| format!("{}-{part}-{}", self.habit, self.day));
        let resume = (!self.skipped).then(|| format!("{}-skip-{}", self.habit, self.day));
        let amount = if self.skipped {
            0.
        } else if self.check {
            1.
        } else {
            self.amount
        };
        json!({"id":id,"resume":resume,"amount":amount})
    }
}

/// The caller allocates an ID only for a new additive entry. Stable check,
/// skip and total IDs take priority over a replayable request identifier.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteLog {
    #[serde(flatten)]
    log: Log,
    device: String,
    at: String,
    time_zone: String,
    request_id: Option<String>,
}
impl WriteLog {
    pub fn apply(&self) -> Value {
        let plan = self.log.plan();
        let id = plan["id"].as_str().or(self.request_id.as_deref());
        json!({
            "resume":plan["resume"],
            "row":{"schemaVersion":1,"id":id,"habitId":self.log.habit,"date":self.log.day,"timeZone":self.time_zone,
              "status":if self.log.skipped{"skipped"}else{"progress"},"amount":plan["amount"],
              "deletedAt":null,"updatedAt":self.at,"createdAt":self.at,"createdOnDeviceId":self.device}
        })
    }
}

#[derive(Deserialize)]
pub struct Total {
    check: bool,
    amount: f64,
    recorded: f64,
}
impl Total {
    pub fn plan(&self) -> Value {
        if self.amount < self.recorded || self.amount > 1e9 {
            return json!({"error":"belowRecorded"});
        }
        if self.check && self.amount != 0. && self.amount != 1. {
            return json!({"error":"check"});
        }
        let manual = self.amount - self.recorded;
        json!({"manual":manual,"create":manual>0.||!self.check})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fractional_limits() {
        assert_eq!(level(1. + 1e-9, 1., 1., true), 0);
        assert_eq!(level(1. + 1e-6, 1., 1., true), 1);
        assert_eq!(level(0.999, 1., f64::INFINITY, false), -1);
    }
    #[test]
    fn check_in_reuses_the_day_and_resumes_a_skip() {
        let log = Log {
            habit: "h".into(),
            day: "2024-02-29".into(),
            check: true,
            skipped: false,
            total: false,
            amount: 0.,
        };
        assert_eq!(
            log.plan(),
            json!({"id":"h-day-2024-02-29","resume":"h-skip-2024-02-29","amount":1.})
        );
        assert_eq!(
            Log {
                check: false,
                ..log
            }
            .plan()["id"],
            Value::Null
        );
        assert_eq!(
            Total {
                amount: 0.,
                recorded: 0.,
                check: true
            }
            .plan()["create"],
            false
        );
        assert_eq!(
            Total {
                amount: 1.,
                recorded: 2.,
                check: false
            }
            .plan()["error"],
            "belowRecorded"
        );
    }
}
