import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: "AIzaSyBIx968R0oAKKsZmJbojuwpj0Tz2XpFjEU",
  authDomain: "kulii-6817b.firebaseapp.com",
  projectId: "kulii-6817b",
  storageBucket: "kulii-6817b.firebasestorage.app",
  messagingSenderId: "612585868470",
  appId: "1:612585868470:web:dde66dfb6673ab7756ea17",
  measurementId: "G-45V0K0BN8B"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export default app;
