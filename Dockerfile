FROM node:22-alpine
# Tesseract reads the text on receipt photos (OCR). It runs inside this image: no internet and no outside service.
# More languages: add e.g. tesseract-ocr-data-chi_tra here and set OCR_LANGS=eng+chi_tra in .env.
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-eng
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "app.js"]
