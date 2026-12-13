
require("dotenv").config();

const { MongoClient } = require("mongodb");
const readline = require("readline/promises");
const { stdin: input, stdout: output } = require("process");

async function main() {
  const rl = readline.createInterface({ input, output });

  const email = (
    await rl.question("Admin account email: ")
  ).trim().toLowerCase();

  rl.close();

  if (!email) {
    console.log("Email is required.");
    return;
  }

  const client = new MongoClient(process.env.MONGODB_URI);

  try {
    await client.connect();

    const db = client.db(process.env.DB_NAME || "pizzahub");

    const result = await db.collection("user").updateOne(
      { email },
      {
        $set: {
          role: "admin",
          isBlocked: false,
        },
      }
    );

    if (result.matchedCount === 0) {
      console.log("User not found. Register this email first.");
    } else {
      console.log("Admin role assigned successfully!");
      console.log("Please logout and login again.");
    }
  } catch (error) {
    console.error("Error:", error.message);
  } finally {
    await client.close();
  }
}

main();
