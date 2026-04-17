import clientPromise from "@/lib/mongodb";

type SavePayload = {
  idea: string;
  result: unknown;
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SavePayload;
    console.log("[validations.save] request_received", {
      hasIdea: typeof body?.idea === "string",
      hasResult: Boolean(body?.result),
    });

    if (!body?.idea || typeof body.idea !== "string" || body.idea.trim().length < 10) {
      return Response.json(
        { error: "Invalid idea payload. Provide a valid idea (min 10 chars)." },
        { status: 400 }
      );
    }

    if (!body?.result || typeof body.result !== "object") {
      return Response.json(
        { error: "Invalid result payload. Provide agent result object." },
        { status: 400 }
      );
    }

    const dbName = process.env.MONGODB_DB || "saas_validator";
    const collectionName = process.env.MONGODB_COLLECTION || "validations";

    const client = await clientPromise;
    const db = client.db(dbName);
    const collection = db.collection(collectionName);

    const resultAny = body.result as {
      passed?: boolean;
      totalAttempts?: number;
      final?: { eval?: { avgScore?: number } } | null;
      original?: { eval?: { avgScore?: number } };
      interview?: { answers?: Record<string, string> } | null;
    };

    const doc = {
      source: "web-ui",
      createdAt: new Date(),
      input: {
        idea: body.idea.trim(),
      },
      output: body.result,
      summary: {
        passed: Boolean(resultAny?.passed),
        totalAttempts: Number(resultAny?.totalAttempts ?? 0),
        originalScore: Number(resultAny?.original?.eval?.avgScore ?? 0),
        finalScore: Number(
          resultAny?.final?.eval?.avgScore ?? resultAny?.original?.eval?.avgScore ?? 0
        ),
        answeredQuestions: Object.keys(resultAny?.interview?.answers ?? {}).length,
      },
    };

    const insert = await collection.insertOne(doc);
    console.log("[validations.save] insert_success", {
      id: insert.insertedId.toString(),
      db: dbName,
      collection: collectionName,
    });

    return Response.json({
      ok: true,
      id: insert.insertedId.toString(),
      db: dbName,
      collection: collectionName,
      createdAt: doc.createdAt.toISOString(),
    });
  } catch (err: any) {
    console.error("[validations.save] insert_error", {
      message: err?.message,
      stack: err?.stack,
    });
    return Response.json(
      { error: err?.message || "Failed to save validation result." },
      { status: 500 }
    );
  }
}
