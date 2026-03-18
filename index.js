require('dotenv').config();

const BASE_API_URL = process.env.BASE_API_URL;
const GET_PATIENTS_PATH = "patients";
const POST_SUBMISSION_PATH = "submit-assessment";
const TOO_MANY_REQUESTS_STATUS = 429;
const API_KEY = process.env.API_KEY;

const getPatientsUrl = new URL(`${BASE_API_URL}/${GET_PATIENTS_PATH}`);
const getPatientsRequest = () => fetch(getPatientsUrl.href, {
    method: 'GET',
    headers: {
        'Content-Type': 'application/json',
        'x-api-key': API_KEY,
    },
});

async function apiFetchWithRetry(request, maxRetries = 5, initialDelayMs = 1000) {
    let retryCount = 0;
    let lastRequestError = null;

    while (retryCount <= maxRetries) {
        let retryTimeMs = (initialDelayMs * Math.pow(2, retryCount));
        try {
            const response = await request();
            if (response.status === 429) {
                const retryAfter = response.headers.get('Retry-After');
                if (retryAfter) {
                    retryTimeMs = retryAfter;
                }
            }

            if (!response.ok) {
                if (response.status >= 400 && response.status < 500 && response.status !== TOO_MANY_REQUESTS_STATUS) {
                    console.error(`HTTP client error: ${response.status} - ${response.statusText}`);
                    break;
                } else {
                    throw new Error(`HTTP transient error: ${response.status} - ${response.statusText}`);
                }
            }

            return response;
        } catch (error) {
            lastRequestError = error;
            console.warn(`Attempt ${retryCount + 1} failed.`, error.message);
            if (retryCount === maxRetries) {
                break;
            }

            console.log(`Waiting ${retryTimeMs} ms before retrying request...`);
            await new Promise(resolve => setTimeout(resolve, retryTimeMs));
            retryCount++;
        }
    }

    throw new Error(`Failed API call after ${maxRetries} retries. Last error: ${lastRequestError.message}`);
}

function submitResults(results) {
    const submitUrl = new URL(`${BASE_API_URL}/${POST_SUBMISSION_PATH}`);
    fetch(submitUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': API_KEY,
        },
        body: JSON.stringify(results)
    })
        .then(response => response.json())
        .then(data => console.log('Assessment Results:', data))
        .catch(error => console.error(`Submission error: ${error.message}`));
}

async function getDataPages(numberOfPages) {
    for (let i = 1; i <= numberOfPages; i++) {
        getPatientsUrl.searchParams.set('page', i);
        await apiFetchWithRetry(getPatientsRequest)
            .then(response => response.json())
            .then(data => {
                console.log(data);
                assessTotalRisk(data);
            })
            .catch(error => console.error('GET failed:', error));
    }
}

function assessBloodPressureRisk(systolic, diastolic) {
    if (systolic >= 140 || diastolic >= 90) {
        return 3;
    }

    if ((systolic >= 130 && systolic <= 139) || (diastolic >= 80 && diastolic <= 89)) {
        return 2;
    }

    if ((systolic >= 120 && systolic <= 129) && (diastolic < 80)) {
        return 1;
    }

    return 0;
}

function assessTemperatureRisk(temperature) {
    if (temperature >= 101.0) {
        return 2;
    }

    if (temperature >= 99.6 && temperature <= 100.9) {
        return 1;
    }

    return 0;
}

function assessTotalRisk(jsonData) {
    const data = Object.values(jsonData)[0];
    data.forEach(entry => {
        let bloodPressureScore = 0;
        let temperatureScore = 0;
        let ageScore = 0;
        let totalRiskScore = 0;

        let bloodPressure = entry.blood_pressure;
        if (bloodPressure === undefined) {
            dataIssuePatients.push(entry.patient_id);
        } else {
            let bloodPressureReading = bloodPressure.split('/');
            let systolic = parseInt(bloodPressureReading[0]);
            let diastolic = parseInt(bloodPressureReading[1]);

            if (systolic === NaN || diastolic === NaN) {
                dataIssuePatients.push(entry.patient_id);
            } else {
                bloodPressureScore = assessBloodPressureRisk(systolic, diastolic);
            }
        }

        let temperature = parseFloat(entry.temperature);
        if (temperature === NaN) {
            dataIssuePatients.push(entry.patient_id);
        } else {
            temperatureScore = assessTemperatureRisk(temperature);
            if (temperatureScore > 0) {
                feverPatients.push(entry.patient_id);
            }
        }

        let ageRisk = parseInt(entry.age);
        if (ageRisk === NaN) {
            dataIssuePatients.push(entry.patient_id)
        } else {
            if (ageRisk > 65) {
                ageScore = 2;
            } else if (ageRisk >= 40 && ageRisk <= 65) {
                ageScore = 1;
            }
        }

        totalRiskScore = bloodPressureScore + temperatureScore + ageScore;
        if (totalRiskScore >= 4) {
            highRiskPatients.push(entry.patient_id);
        }
    });
}

let highRiskPatients = [];
let feverPatients = [];
let dataIssuePatients = [];

getDataPages(10).then(() => {
    const results = {
        high_risk_patients: highRiskPatients,
        fever_patients: feverPatients,
        data_quality_issues: dataIssuePatients,
    };
    submitResults(results);
});
