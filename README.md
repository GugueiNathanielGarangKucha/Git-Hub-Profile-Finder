# GitHub Profile Finder & Visualizer

A web application that fetches GitHub user profiles and creates interactive visualizations showing language usage and commit history.

## Features

- **Profile Search**: Search any GitHub username to view their profile information
- **Language Usage Chart**: Doughnut chart showing the distribution of programming languages used in repositories
- **Commit History Chart**: Line chart displaying commit activity over time
- **Responsive Design**: Works seamlessly on desktop and mobile devices
- **Error Handling**: Graceful error messages for invalid usernames or API issues
- **Loading States**: Visual feedback while fetching data

## Technologies Used

- **HTML5**: Semantic markup structure
- **CSS3**: Modern styling with gradients, animations, and responsive grid layout
- **JavaScript (ES6+)**: Modern JavaScript with async/await and class-based architecture
- **Chart.js**: Powerful charting library for data visualization
- **GitHub REST API**: Fetching user profile, repositories, and commit data

## How to Use

1. Open `index.html` in your web browser
2. Enter a GitHub username in the search box
3. Click "Search" or press Enter
4. View the profile information and interactive charts

## API Endpoints Used

- `/users/{username}` - User profile information
- `/users/{username}/repos` - User repositories
- `/repos/{username}/{repo}/commits` - Commit history for repositories

## File Structure

```
├── index.html          # Main HTML structure
├── styles.css          # Styling and responsive design
├── script.js           # Main application logic
└── README.md           # This file
```

## Features Details

### Profile Display
- Avatar image
- Name and username
- Bio description
- Follower/following counts
- Repository count
- Direct link to GitHub profile

### Language Usage Visualization
- Doughnut chart showing top 10 programming languages
- Percentage breakdown of language usage
- Color-coded legend
- Interactive tooltips

### Commit History
- Line chart showing commit activity over the last 30 days
- Smooth curve with gradient fill
- Hover tooltips for detailed information
- Responsive scaling

## Error Handling

- Invalid username detection
- API rate limiting handling
- Network error recovery
- User-friendly error messages

## Browser Compatibility

- Chrome 60+
- Firefox 55+
- Safari 12+
- Edge 79+

## Notes

- Uses GitHub's public API (no authentication required)
- API rate limits apply (60 requests per hour for unauthenticated requests)
- Some private repositories may not be accessible
- Commit data is limited to the most recent activity for performance
