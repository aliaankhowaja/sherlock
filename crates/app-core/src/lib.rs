pub mod appproc;
pub mod diagnosis;
pub mod health;
pub mod ingestion;
pub mod jobs;
pub mod langsmith;
pub mod runner;
pub mod sessions;
pub mod setup;
pub mod steps;
pub mod topology;

pub fn add(left: u64, right: u64) -> u64 {
    left + right
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_works() {
        let result = add(2, 2);
        assert_eq!(result, 4);
    }
}
