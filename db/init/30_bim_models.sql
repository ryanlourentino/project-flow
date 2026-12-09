-- BIM models (site map: "BIM Upload", the step before AI-based predictive procurement): a Contractor uploads the
-- building model of a project. IFC files (the open BIM standard, plain text) are read by the server: how many walls,
-- slabs, columns, beams ... the model has, with their volume, area and length (the "base quantities" in the file).
-- Revit (.rvt) and Navisworks (.nwd, .nwc) files are stored and can be downloaded, but not read (closed formats).
-- Uploading is for every Contractor; reading the quantities is a Professional plan tool.
-- The files are kept in uploads/bim/ (not public): the app sends them only to the project's Contractor and site team.
USE projectflow;
SET NAMES 'utf8mb4';

--   discipline:  which part of the building the model shows
--   file_url:    where the file is stored on the server ("bim/<random name>")
--   file_format: IFC, RVT, NWD or NWC (from the file name ending, checked on upload)
--   uploaded_by: the user who uploaded it
--   ifc_schema, ifc_project_name, storey_count, read_at: what the reader found (NULL = not read yet)
--   read_error:  why the file could not be read (NULL = no problem)
CREATE TABLE IF NOT EXISTS BimModels (
  model_id         INT AUTO_INCREMENT PRIMARY KEY,
  proj_id          INT NOT NULL,
  title            VARCHAR(150) NOT NULL,
  discipline       ENUM('Architecture', 'Structure', 'MEP', 'Other') NOT NULL DEFAULT 'Other',
  file_url         VARCHAR(500) NOT NULL,
  file_name        VARCHAR(255) NOT NULL,
  file_size        BIGINT NOT NULL,
  file_format      ENUM('IFC', 'RVT', 'NWD', 'NWC') NOT NULL,
  uploaded_by      INT NULL,
  uploaded_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ifc_schema       VARCHAR(20) NULL,
  ifc_project_name VARCHAR(255) NULL,
  storey_count     INT NULL,
  read_at          DATETIME NULL,
  read_error       VARCHAR(255) NULL,
  CONSTRAINT fk_bim_project FOREIGN KEY (proj_id) REFERENCES Projects (proj_id),
  CONSTRAINT fk_bim_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES Users (user_id) ON DELETE SET NULL,
  CONSTRAINT chk_bim_size CHECK (file_size > 0)
);

-- The quantities read from an IFC model, one row per kind of building element ("Walls", "Slabs", ...).
--   element_count: how many elements of that kind
--   volume_m3, area_m2, length_m: the sum of their base quantities, in metres (NULL = the file has none)
CREATE TABLE IF NOT EXISTS BimQuantities (
  model_id      INT NOT NULL,
  element_group VARCHAR(50) NOT NULL,
  element_count INT NOT NULL,
  volume_m3     DECIMAL(16,3) NULL,
  area_m2       DECIMAL(16,3) NULL,
  length_m      DECIMAL(16,3) NULL,
  PRIMARY KEY (model_id, element_group),
  CONSTRAINT fk_quantities_model FOREIGN KEY (model_id) REFERENCES BimModels (model_id) ON DELETE CASCADE
);
