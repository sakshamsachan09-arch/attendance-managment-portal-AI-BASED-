import os
import urllib.request

# Directory to save the model files
MODELS_DIR = os.path.join("static", "models")

# Base URL on GitHub for the pre-trained weights
BASE_URL = "https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights/"

# List of files we need for SSD Mobilenet, Landmark 68, and Face Recognition models
MODEL_FILES = [
    "ssd_mobilenetv1_model-weights_manifest.json",
    "ssd_mobilenetv1_model-shard1",
    "face_landmark_68_model-weights_manifest.json",
    "face_landmark_68_model-shard1",
    "face_recognition_model-weights_manifest.json",
    "face_recognition_model-shard1"
]

def main():
    # Ensure static/models folder exists
    if not os.path.exists(MODELS_DIR):
        print(f"Creating directory: {MODELS_DIR}")
        os.makedirs(MODELS_DIR)

    print("Downloading face-api.js weights files. This may take a minute...")
    
    for filename in MODEL_FILES:
        target_path = os.path.join(MODELS_DIR, filename)
        if os.path.exists(target_path):
            print(f"File already exists: {filename} - Skipping.")
            continue
            
        url = BASE_URL + filename
        print(f"Downloading {filename} from {url}...")
        try:
            # We add a user agent header to prevent potential rate limits or blocks
            req = urllib.request.Request(
                url, 
                headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
            )
            with urllib.request.urlopen(req) as response:
                with open(target_path, 'wb') as out_file:
                    out_file.write(response.read())
            print(f"Successfully downloaded: {filename}")
        except Exception as e:
            print(f"Error downloading {filename}: {e}")

if __name__ == "__main__":
    main()
