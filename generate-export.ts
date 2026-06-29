import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs } from 'firebase/firestore';
import firebaseConfig from './firebase-applet-config.json';
import * as fs from 'fs';
import * as path from 'path';

const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

const collections = [
  'settings',
  'incoming',
  'outgoing',
  'students',
  'standards',
  'staff',
  'announcements',
  'notifications',
  'tickets',
  'supervisors',
  'custom_services',
  'accreditation_elements'
];

interface ColumnMeta {
  name: string;
  type: string;
}

// Escape helper for MySQL strings
function escapeSqlString(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'object') {
    const jsonStr = JSON.stringify(val);
    return `'${jsonStr.replace(/'/g, "''").replace(/\\/g, "\\\\")}'`;
  }
  const str = String(val);
  return `'${str.replace(/'/g, "''").replace(/\\/g, "\\\\")}'`;
}

// Convert column types from js/ts types
function inferMySQLType(columnName: string, values: any[]): string {
  if (columnName === 'id') return 'VARCHAR(128) PRIMARY KEY';
  
  let hasString = false;
  let hasNumber = false;
  let hasBoolean = false;
  let hasObject = false;
  let maxLength = 0;

  for (const v of values) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'boolean') hasBoolean = true;
    else if (typeof v === 'number') hasNumber = true;
    else if (typeof v === 'object') hasObject = true;
    else {
      hasString = true;
      const len = String(v).length;
      if (len > maxLength) maxLength = len;
    }
  }

  if (hasObject) return 'JSON';
  if (hasBoolean) return 'BOOLEAN';
  if (hasNumber) return 'DOUBLE';
  if (hasString) {
    if (maxLength > 255 || columnName.toLowerCase().includes('text') || columnName.toLowerCase().includes('desc') || columnName.toLowerCase().includes('content') || columnName.toLowerCase().includes('instruction') || columnName.toLowerCase().includes('rule')) {
      return 'TEXT';
    }
    return `VARCHAR(${Math.max(255, maxLength + 50)})`;
  }
  return 'VARCHAR(255)';  // Default fallback
}

async function main() {
  const allData: Record<string, any[]> = {};
  console.log("🚀 Starting database export to JSON and MySQL...");

  // 1. Load data from Firestore
  for (const col of collections) {
    try {
      const snap = await getDocs(collection(db, col));
      allData[col] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      console.log(`✅ Loaded collection '${col}': ${allData[col].length} documents retrieved.`);
    } catch (err: any) {
      console.error(`❌ Error reading collection '${col}':`, err.message);
      allData[col] = [];
    }
  }

  // Define target directories
  const publicDir = path.join(process.cwd(), 'public');
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  // 2. Export raw JSON backup
  const jsonPath = path.join(publicDir, 'backup_firestore_data.json');
  fs.writeFileSync(jsonPath, JSON.stringify(allData, null, 2), 'utf-8');
  console.log(`📦 Written Firestore JSON backup to: ${jsonPath}`);

  // 3. Generate MySQL Migration script
  let sqlContent = `-- =========================================================================\n`;
  sqlContent += `-- MySQL Migration Script for Huda University (كلية الهدى الجامعة)\n`;
  sqlContent += `-- Generated on: ${new Date().toISOString()}\n`;
  sqlContent += `-- Preserves all current database contents and establishes correct schemas\n`;
  sqlContent += `-- =========================================================================\n\n`;

  sqlContent += `CREATE DATABASE IF NOT EXISTS huda_university_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n`;
  sqlContent += `USE huda_university_db;\n\n`;
  sqlContent += `SET FOREIGN_KEY_CHECKS = 0;\n\n`;

  for (const [colName, docs] of Object.entries(allData)) {
    sqlContent += `-- -----------------------------------------------------\n`;
    sqlContent += `-- Schema and Seed Data for Table \`${colName}\`\n`;
    sqlContent += `-- -----------------------------------------------------\n`;
    sqlContent += `DROP TABLE IF EXISTS \`${colName}\`;\n`;

    // Gather all fields dynamically across all documents in this collection
    const fieldSet = new Set<string>();
    fieldSet.add('id'); // Ensure id always exists
    
    docs.forEach(doc => {
      Object.keys(doc).forEach(key => fieldSet.add(key));
    });

    const columns: ColumnMeta[] = [];
    fieldSet.forEach(field => {
      // Gather all known values for this field to infer typing
      const values = docs.map(d => d[field]);
      const type = inferMySQLType(field, values);
      columns.push({ name: field, type });
    });

    // Write table creation query
    sqlContent += `CREATE TABLE \`${colName}\` (\n`;
    const colDefinitions = columns.map(c => `  \`${c.name}\` ${c.type}`);
    sqlContent += colDefinitions.join(',\n');
    sqlContent += `\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;\n\n`;

    // Write insert queries
    if (docs.length > 0) {
      sqlContent += `-- Seed Data for \`${colName}\` (${docs.length} rows)\n`;
      
      const colNamesCsv = columns.map(c => `\`${c.name}\``).join(', ');
      
      // Batch rows to avoid hitting MySQL single statement limits
      docs.forEach(doc => {
        const valuesCsv = columns.map(c => {
          const val = doc[c.name];
          return escapeSqlString(val);
        }).join(', ');
        
        sqlContent += `INSERT INTO \`${colName}\` (${colNamesCsv}) VALUES (${valuesCsv});\n`;
      });
      sqlContent += `\n`;
    } else {
      sqlContent += `-- No records to seed for \`${colName}\`\n\n`;
    }
  }

  sqlContent += `SET FOREIGN_KEY_CHECKS = 1;\n`;

  const sqlPath = path.join(publicDir, 'huda_university_mysql_migration.sql');
  fs.writeFileSync(sqlPath, sqlContent, 'utf-8');
  console.log(`💾 Written MySQL Migration Script to: ${sqlPath}`);
  console.log(`🎉 Finished successfully! Both files are saved inside the '/public' folder.`);
  process.exit(0);
}

main().catch(err => {
  console.error("❌ Export crashed:", err);
  process.exit(1);
});
